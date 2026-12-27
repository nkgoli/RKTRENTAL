// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), fetch: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import { FileMenu } from '@/components/files/FileMenu';
import { MemberContext } from '@/components/shell/member';
import { ToastProvider } from '@/components/ui';
import type { Member } from '@/lib/auth/areas';
import { FREE, type FileEntry } from '@/lib/storage/acts';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const groups = [
  { label: 'Leases', places: [{ value: 'lease:dana', label: 'Dana Das · Maple Court · Unit 2B' }] },
  { label: 'Homes', places: [{ value: 'unit:2b', label: 'Maple Court · Unit 2B' }] },
];
const file = (change: Partial<FileEntry> = {}): FileEntry => ({
  id: 'f1',
  name: 'Scan 0012.pdf',
  kind: 'LEASE',
  mimeType: 'application/pdf',
  caption: null,
  place: 'lease:dana',
  acts: FREE,
  ...change,
});
const photo = (change: Partial<FileEntry> = {}) =>
  file({ name: 'IMG_1.jpg', kind: 'PHOTO', mimeType: 'image/jpeg', place: 'unit:2b', ...change });

/** What the server answers to a change, one after the other. The places are always there. */
let answers: (Response | Error)[] = [];
const saved = (now: Partial<FileEntry> & { unitId?: string; leaseId?: string } = {}) =>
  Response.json({ file: { ...file(), leaseId: 'dana', unitId: null, propertyId: null, ...now } });
const refused = (error: string, field?: string, status = 400) =>
  Response.json({ error, code: 'VALIDATION', field }, { status });
/** What was asked of the server, besides the places. */
const asked = () =>
  mocks.fetch.mock.calls
    .filter(([address]) => !address.endsWith('/places'))
    .map(([address, { method, body }]) => [method, address, ...(body ? [JSON.parse(body)] : [])]);

beforeEach(() => {
  browserParts();
  answers = [];
  mocks.fetch.mockImplementation(async (address: string) => {
    if (address.endsWith('/places')) return Response.json({ groups });
    const answer = answers.shift();
    if (!answer || answer instanceof Error) throw answer ?? new Error('Nothing was expected.');
    return answer;
  });
  vi.stubGlobal('fetch', mocks.fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** A list of files that puts the leases first, the way the lease's page does. */
const list = (files: FileEntry[], who: Member = { role: 'MANAGER' }) => (
  <ToastProvider>
    <MemberContext.Provider value={who}>
      <section aria-label="Files" data-files tabIndex={-1}>
        {[true, false].map((first) => (
          <div key={String(first)}>
            {files
              .filter(({ kind }) => (kind === 'LEASE') === first)
              .map((one) => (
                <FileMenu key={one.id} file={one} />
              ))}
          </div>
        ))}
      </section>
    </MemberContext.Provider>
  </ToastProvider>
);
const show = (of: FileEntry, who?: Member) => render(list([of], who));
const menu = () => screen.getByRole('button', { name: /^More for / });
const entries = () =>
  [...document.querySelectorAll<HTMLButtonElement>('.row-menu-panel button')].map(
    ({ textContent, disabled }) => `${textContent}${disabled ? ' (off)' : ''}`,
  );
async function choose(entry: string) {
  await userEvent.click(menu());
  await userEvent.click(screen.getByRole('button', { name: entry }));
}
const dialog = (name: string | RegExp = /./) => screen.getByRole('dialog', { name });
const press = (name: string) => pressButton(name, dialog());
const labels = () =>
  [...dialog().querySelectorAll('.field-label')].map(({ textContent }) => textContent);
const field = (name: string | RegExp) =>
  within(dialog()).getByLabelText<HTMLInputElement & HTMLSelectElement>(name);
const fill = (name: string | RegExp, value: string) =>
  fireEvent.change(field(name), { target: { value } });
/** The places are there to choose from. */
const loaded = () => waitFor(() => expect(field('Belongs to').disabled).toBe(false));
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
/** Where the focus is. */
const focused = () => document.activeElement?.getAttribute('aria-label');
const said = () => document.querySelector('.toast')?.textContent ?? '';
const problem = (name: string | RegExp) =>
  document.getElementById(field(name).getAttribute('aria-describedby') ?? '')?.textContent;

describe('a file', () => {
  it('can get another name, another type and another place', async () => {
    answers = [saved({ leaseId: undefined, unitId: '2b' })];
    show(file());
    expect(entries()).toEqual(['Edit ', 'Delete ']);
    await choose('Edit');
    expect(dialog('Edit file')).toBeTruthy();
    expect(labels()).toEqual(['Name', 'Type', 'Belongs to']);
    await loaded();
    expect([field('Name').value, field('Type').value, field('Belongs to').value]).toEqual([
      'Scan 0012.pdf',
      'LEASE',
      'lease:dana',
    ]);
    expect([...field('Belongs to').options].map(({ text }) => text)).toEqual([
      'Dana Das · Maple Court · Unit 2B',
      'Maple Court · Unit 2B',
    ]);
    fill('Name', 'Floor plan.pdf');
    fill('Type', 'OTHER');
    fill('Belongs to', 'unit:2b');
    await press('Save');
    await gone();
    expect(asked()).toEqual([
      [
        'PATCH',
        '/api/files/f1',
        { name: 'Floor plan.pdf', kind: 'OTHER', targetType: 'unit', targetId: '2b' },
      ],
    ]);
    expect(said()).toContain('File saved');
    expect(mocks.refresh).toHaveBeenCalledOnce();
    // It is about to leave this list, and its menu with it.
    expect(focused()).toBe('Files');
  });

  it('keeps the focus when it turns up in another group', async () => {
    const other = file({ id: 'f2', name: 'Other.pdf' });
    const { rerender } = render(list([file(), other]));
    const change = async (kind: string) => {
      answers = [saved({ kind })];
      await userEvent.click(screen.getByRole('button', { name: 'More for Scan 0012.pdf' }));
      await userEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0]);
      await loaded();
      fill('Type', kind);
      await press('Save');
      await gone();
      expect(focused()).toBe('Files');
    };
    await change('NOTICE');
    // What somebody has added meanwhile turns up with it.
    const added = file({ id: 'f3', name: 'New.pdf', kind: 'NOTICE' });
    rerender(list([added, file({ kind: 'NOTICE' }), other]));
    expect(focused()).toBe('More for Scan 0012.pdf');
    // Notices and disclosures stand together.
    await change('DISCLOSURE');
    rerender(list([file({ kind: 'DISCLOSURE' }), other]));
    expect(focused()).toBe('More for Scan 0012.pdf');
    // Whoever has gone on by then isn't called back.
    await change('LEASE');
    screen.getByRole('button', { name: 'More for Other.pdf' }).focus();
    rerender(list([file(), other]));
    expect(focused()).toBe('More for Other.pdf');
  });

  it('is only told what was changed, so that nothing else is put back', async () => {
    answers = [saved({ name: 'Lease 2026.pdf' })];
    show(file());
    await choose('Edit');
    await loaded();
    fill('Name', 'Lease 2026.pdf');
    await press('Save');
    await gone();
    expect(asked()).toEqual([['PATCH', '/api/files/f1', { name: 'Lease 2026.pdf' }]]);
    expect(focused()).toBe('More for Scan 0012.pdf');
  });

  it('says beside a field what is wrong with it, and keeps what was typed', async () => {
    answers = [
      refused('Enter a name.', 'name'),
      refused('This file has changed. Reload the page.', undefined, 409),
      new Response(null, { status: 500 }),
      new Error('No connection'),
      saved(),
    ];
    show(file());
    await choose('Edit');
    await loaded();
    fill('Name', ' ');
    await press('Save');
    await waitFor(() => expect(problem('Name')).toBe('Enter a name.'));
    expect(document.activeElement).toBe(field('Name'));
    fill('Name', 'Lease.pdf');
    await press('Save');
    await within(dialog()).findByText('This file has changed. Reload the page.');
    for (let left = 2; left; left--) {
      await press('Save');
      await within(dialog()).findByText('The file could not be saved. Try again.');
    }
    expect(field('Name').value).toBe('Lease.pdf');
    expect(mocks.refresh).not.toHaveBeenCalled();
    await press('Save');
    await gone();
  });

  it('can be renamed while its places could not be loaded', async () => {
    answers = [saved()];
    mocks.fetch.mockImplementationOnce(async () => new Response(null, { status: 500 }));
    show(file());
    await choose('Edit');
    await waitFor(() =>
      expect(problem('Belongs to')).toBe('The places could not be loaded. Try again.'),
    );
    expect(field('Belongs to').disabled).toBe(true);
    fill('Name', 'Lease.pdf');
    await press('Save');
    await gone();
    expect(asked()).toEqual([['PATCH', '/api/files/f1', { name: 'Lease.pdf' }]]);
  });

  it('says when the tenant is going to see it', async () => {
    show(file({ kind: 'OTHER', place: 'unit:2b', mimeType: 'image/png' }));
    await choose('Edit');
    await loaded();
    const hint = () => within(dialog()).queryByText('Visible to the tenant');
    expect(hint()).toBeNull();
    fill('Belongs to', 'lease:dana');
    expect(hint()).toBeTruthy();
    for (const type of ['ID', 'PHOTO']) {
      fill('Type', type);
      expect(hint()).toBeNull();
    }
    fill('Type', 'NOTICE');
    expect(hint()).toBeTruthy();
  });

  it('is deleted after a question, and stays while it can’t be', async () => {
    answers = [
      new Response(null, { status: 500 }),
      refused('This file is part of a lease that was sent, so it stays as it is.', undefined, 403),
      new Response(null, { status: 204 }),
    ];
    show(file());
    await choose('Delete');
    expect(dialog('Delete Scan 0012.pdf?').textContent).toContain('This can’t be undone.');
    expect(document.activeElement?.textContent).toBe('Cancel');
    expect(asked()).toEqual([]);
    await press('Delete');
    await within(dialog()).findByText('The file could not be deleted. Try again.');
    await press('Delete');
    await within(dialog()).findByText(
      'This file is part of a lease that was sent, so it stays as it is.',
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
    await press('Delete');
    await gone();
    expect(asked()).toEqual(Array(3).fill(['DELETE', '/api/files/f1']));
    expect(said()).toContain('Scan 0012.pdf deleted');
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(focused()).toBe('Files');
  });

  it('is as good as deleted when somebody else was faster', async () => {
    answers = [new Response(null, { status: 404 })];
    show(file());
    await choose('Delete');
    await press('Delete');
    await gone();
    expect(said()).toContain('Scan 0012.pdf deleted');
  });
});

describe('a file that was sent', () => {
  it('stays as it is, and says why', () => {
    show(file({ acts: { ...FREE, sentWith: 'lease' } }));
    expect(entries()).toEqual(['Edit Part of the lease (off)', 'Delete Part of the lease (off)']);
    cleanup();
    show(file({ acts: { ...FREE, sentWith: 'statement' } }));
    expect(entries()).toEqual(['Edit Already sent (off)', 'Delete Already sent (off)']);
  });

  it('is left out of the next version, and put back', async () => {
    answers = [refused('This file was signed with the lease.', undefined, 403), saved()];
    const pets = (leave: 'out' | 'back') =>
      file({ kind: 'ADDENDUM', acts: { ...FREE, sentWith: 'lease', leave } });
    const { rerender } = show(pets('out'));
    await choose('Leave out of the lease');
    expect(dialog('Leave Scan 0012.pdf out of the lease?')).toBeTruthy();
    await press('Leave out');
    await within(dialog()).findByText('This file was signed with the lease.');
    await press('Leave out');
    await gone();
    expect(asked()).toEqual(Array(2).fill(['PATCH', '/api/files/f1', { leftOut: true }]));
    expect(said()).toContain('Scan 0012.pdf left out');
    expect(focused()).toBe('Files');
    rerender(list([pets('back')]));
    expect(focused()).toBe('More for Scan 0012.pdf');

    mocks.fetch.mockClear();
    answers = [saved()];
    await choose('Put back in the lease');
    expect(dialog('Put Scan 0012.pdf back in the lease?')).toBeTruthy();
    await press('Put back');
    await gone();
    expect(asked()).toEqual([['PATCH', '/api/files/f1', { leftOut: false }]]);
    await screen.findByText('Scan 0012.pdf put back');
  });
});

describe('a photo', () => {
  it('goes by what it shows, once somebody has said it', async () => {
    answers = [saved({ unitId: '2b', leaseId: undefined })];
    show(photo());
    await choose('Edit');
    expect(dialog('Edit photo')).toBeTruthy();
    await loaded();
    expect(labels()).toEqual(['Name', 'Type', 'CaptionOptional', 'Belongs to']);
    fill(/^Caption/, 'Kitchen');
    await press('Save');
    await gone();
    expect(asked()).toEqual([['PATCH', '/api/files/f1', { caption: 'Kitchen' }]]);
    expect(said()).toContain('Photo saved');
    cleanup();

    show(photo({ caption: 'Kitchen' }));
    expect(menu().getAttribute('aria-label')).toBe('More for Kitchen');
    await choose('Delete');
    expect(dialog('Delete Kitchen?')).toBeTruthy();
  });

  it('has a caption only as long as it is one', async () => {
    // It keeps what was said about it, in case it becomes one again.
    show(photo({ kind: 'INSPECTION', caption: 'Kitchen' }));
    expect(menu().getAttribute('aria-label')).toBe('More for IMG_1.jpg');
    cleanup();
    show(photo({ caption: 'Kitchen' }));
    await choose('Edit');
    await loaded();
    fill('Type', 'INSPECTION');
    expect(labels()).toEqual(['Name', 'Type', 'Belongs to']);
    // What isn't a picture can't become a photo.
    cleanup();
    show(file());
    await choose('Edit');
    const types = [...field('Type').options].map(({ text }) => text);
    expect(types).toEqual([
      ...['Lease', 'Addendum', 'Disclosure', 'Notice', 'Inspection', 'ID', 'Other'],
    ]);
  });

  it('of a repair stays with it', async () => {
    answers = [saved()];
    show(photo({ acts: { ...FREE, ofRepair: true } }));
    await choose('Edit');
    expect(labels()).toEqual(['Name', 'CaptionOptional']);
    fill(/^Caption/, 'Leak under the sink');
    await press('Save');
    await gone();
    expect(asked()).toEqual([['PATCH', '/api/files/f1', { caption: 'Leak under the sink' }]]);
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it('stays one for a helper who has nothing to do with papers', async () => {
    show(photo(), { role: 'HELPER', areas: ['REPAIRS'] });
    await choose('Edit');
    await loaded();
    expect(labels()).toEqual(['Name', 'CaptionOptional', 'Belongs to']);
    cleanup();
    show(photo(), { role: 'HELPER', areas: ['LEASING'] });
    await choose('Edit');
    expect(labels()).toContain('Type');
  });
});
