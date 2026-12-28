// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ...{ load: vi.fn(), homes: vi.fn(), save: vi.fn(), withdraw: vi.fn(), reopen: vi.fn() },
  ...{ choose: vi.fn(), removal: vi.fn(), erase: vi.fn() },
}));
vi.mock('@/components/shell/go', async (original) => ({
  ...(await original<typeof import('@/components/shell/go')>()),
  load: mocks.load,
}));
vi.mock('@/lib/local-day', () => ({ localToday: () => '2026-12-28' }));
vi.mock('@/app/(manager)/leasing/actions', () => ({
  homesToLetAction: mocks.homes,
  saveApplicationAction: mocks.save,
  withdrawAction: mocks.withdraw,
  reopenAction: mocks.reopen,
  chooseAction: mocks.choose,
  loadApplicationRemovalAction: mocks.removal,
  deleteApplicationAction: mocks.erase,
}));

import { AddApplication } from '@/components/applications/ApplicationDialog';
import { ApplicationMenu } from '@/components/applications/ApplicationMenu';
import { ToastProvider } from '@/components/ui';
import type { ApplicationEntry } from '@/lib/applications/fields';
import type { ApplicationStatus } from '@/lib/screening/policy';
import type { ScopeFilter } from '@/lib/workspace/scope';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const homes = [
  { id: 'elm', name: '18 Elm Street', homes: [{ id: 'e1', name: '18 Elm Street' }] },
  {
    ...{ id: 'maple', name: 'Maple Court' },
    homes: [
      { id: 'm1', name: 'Maple Court 1A' },
      { id: 'm2', name: 'Maple Court 1B' },
    ],
  },
];
const rosa: ApplicationEntry = {
  ...{ id: 'rosa', name: 'Rosa Lind', email: 'rosa@example.test', phone: '512 555 0177' },
  ...{ incomeCents: 420_050, movesIn: '2027-01-15', appliedOn: '2026-12-20', note: 'Has a cat' },
  home: { id: 'm1', name: 'Maple Court 1A' },
};

beforeEach(() => {
  browserParts();
  window.history.replaceState(null, '', '/applications');
  mocks.homes.mockResolvedValue(homes);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const dialog = (name?: string | RegExp) => screen.getByRole<HTMLDialogElement>('dialog', { name });
const field = <E extends HTMLElement = HTMLInputElement>(name: string | RegExp) =>
  within(dialog()).getByLabelText<E>(name);
const home = () => field<HTMLSelectElement>('Home');
const asks = () => [
  dialog().querySelector('h2')!.textContent,
  dialog().querySelector('.dialog-description')!.textContent,
  ...[...dialog().querySelectorAll('.alert')].map(({ textContent }) => textContent),
];
const answers = () =>
  [...dialog().querySelectorAll('.dialog-foot button')].map(({ textContent }) => textContent);
const sent = () => {
  const [id, data] = mocks.save.mock.lastCall!;
  return [id, Object.fromEntries(data)];
};

describe('an application that came on paper', () => {
  const add = async (scope: ScopeFilter = {}) => {
    render(
      <ToastProvider>
        <AddApplication scope={scope} />
      </ToastProvider>,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    // A link on the page asks for it.
    act(() => {
      window.location.hash = '#add-application';
    });
    await screen.findByRole('dialog', { name: 'Add application' });
  };
  const loaded = () => waitFor(() => expect(home().textContent).not.toContain('Loading…'));

  it('is written down for the home the page is about', async () => {
    await add({ propertyId: 'maple', unitId: 'm2' });
    expect(document.activeElement).toBe(field('Full name'));
    expect(field('Applied').value).toBe('2026-12-28');
    await waitFor(() => expect(home().value).toBe('m2'));
    expect(mocks.homes).toHaveBeenCalledExactlyOnceWith(undefined);
    await userEvent.type(field('Full name'), 'Rosa Lind');
    await userEvent.type(field(/^Note/), 'Has a cat');
    mocks.save.mockResolvedValue({ saved: true, id: 'rosa' });
    await pressButton('Add application', dialog());
    await waitFor(() =>
      expect(mocks.load).toHaveBeenCalledExactlyOnceWith(
        '/applications?propertyId=maple&unitId=m2&applicant=rosa&notice=added',
      ),
    );
    expect(sent()).toEqual([
      null,
      {
        ...{ name: 'Rosa Lind', email: '', phone: '', home: 'm2', appliedOn: '2026-12-28' },
        ...{ movesIn: '', income: '', note: 'Has a cat' },
      },
    ]);
  });

  it('needs a home chosen where the page is about more than one', async () => {
    const coming = Promise.withResolvers<typeof homes>();
    mocks.homes.mockReturnValueOnce(coming.promise);
    await add();
    expect(home().selectedOptions[0].textContent).toBe('Loading…');
    coming.resolve(homes);
    await loaded();
    expect(home().selectedOptions[0].textContent).toBe('Choose a home');
    expect(
      [...home().querySelectorAll('optgroup')].map(({ label, children }) => [
        label,
        [...children].map(({ textContent }) => textContent),
      ]),
    ).toEqual([['Maple Court', ['Maple Court 1A', 'Maple Court 1B']]]);
    // A house on its own is no group of homes.
    expect(within(home()).getByText('18 Elm Street').parentElement).toBe(home());
    mocks.save.mockResolvedValueOnce({
      problems: { name: 'Enter the applicant’s full name.', home: 'Choose a home.' },
    });
    await pressButton('Add application', dialog());
    expect(await within(dialog()).findByText('Choose a home.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field('Full name')));
    expect(mocks.load).not.toHaveBeenCalled();
    await userEvent.selectOptions(home(), '18 Elm Street');
    mocks.save.mockResolvedValueOnce({ saved: true, id: 'rosa' });
    await pressButton('Add application', dialog());
    // The page of all homes stays that.
    await waitFor(() =>
      expect(mocks.load).toHaveBeenCalledExactlyOnceWith(
        '/applications?applicant=rosa&notice=added',
      ),
    );
    expect(sent()[1]).toMatchObject({ home: 'e1' });
  });

  it('is for the only home of its building', async () => {
    await add({ propertyId: 'elm' });
    await waitFor(() => expect(home().value).toBe('e1'));
  });

  it('can be opened again by the same link', async () => {
    await add();
    await loaded();
    await pressButton('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(window.location.href).toMatch(/\/applications$/);
    act(() => {
      window.location.hash = '#add-application';
    });
    expect(await screen.findByRole('dialog')).toBeTruthy();
  });

  it('says so when there is no home to choose from', async () => {
    mocks.homes.mockRejectedValueOnce(new Error('offline'));
    await add();
    expect(await screen.findByText('The homes could not be loaded. Try again.')).toBeTruthy();
    cleanup();
    window.history.replaceState(null, '', '/applications');
    mocks.homes.mockResolvedValueOnce([]);
    await add();
    await loaded();
    expect(home().textContent).toBe('No homes');
  });
});

const show = (
  status: ApplicationStatus,
  over: Partial<Parameters<typeof ApplicationMenu>[0]> = {},
) =>
  render(
    <ToastProvider>
      <ApplicationMenu
        {...{ entry: rosa, status, isTenant: false, told: false }}
        scope={{ propertyId: 'maple', unitId: 'm1' }}
        {...over}
      />
    </ToastProvider>,
  );
const press = async (label: string) => {
  await userEvent.click(screen.getByRole('button', { name: 'More about Rosa Lind' }));
  await userEvent.click(screen.getByRole('button', { name: label }));
};
const shown = (notice: string, applicant = '&applicant=rosa') =>
  `/applications?propertyId=maple&unitId=m1${applicant}&notice=${notice}`;

describe('an application that is put right', () => {
  it('shows what it says, and is saved for the same home', async () => {
    show('REVIEW');
    await press('Edit application');
    expect(dialog('Edit application')).toBeTruthy();
    // Its own home is there before the others are.
    expect(home().selectedOptions[0].textContent).toBe('Maple Court 1A');
    expect(mocks.homes).toHaveBeenCalledExactlyOnceWith('m1');
    expect(
      ['Full name', /^Email/, /^Phone/, 'Applied', /^Moving in/, /^Monthly income/, /^Note/].map(
        (name) => field(name).value,
      ),
    ).toEqual([
      ...['Rosa Lind', 'rosa@example.test', '512 555 0177', '2026-12-20', '2027-01-15'],
      ...['4,200.50', 'Has a cat'],
    ]);
    await waitFor(() => expect(home().options).toHaveLength(3));
    await userEvent.clear(field(/^Email/));
    mocks.save.mockResolvedValueOnce({ problems: { appliedOn: 'This date is in the future.' } });
    await pressButton('Save', dialog());
    expect(await within(dialog()).findByText('This date is in the future.')).toBeTruthy();
    mocks.save.mockResolvedValueOnce({ saved: true, id: 'rosa' });
    await pressButton('Save', dialog());
    await waitFor(() => expect(mocks.load).toHaveBeenCalledExactlyOnceWith(shown('saved')));
    expect(sent()).toEqual([
      'rosa',
      {
        ...{ name: 'Rosa Lind', email: '', phone: '512 555 0177', home: 'm1' },
        ...{ appliedOn: '2026-12-20', movesIn: '2027-01-15', income: '4,200.50' },
        note: 'Has a cat',
      },
    ]);
  });

  it.each([
    [{ propertyId: 'maple', unitId: 'm1' }, 'propertyId=elm&unitId=e1&'],
    [{ propertyId: 'maple' }, 'propertyId=elm&'],
    [{}, ''],
  ])('is followed to another home from a page about %o', async (scope, query) => {
    show('SUBMITTED', { scope });
    await press('Edit application');
    await waitFor(() => expect(home().options).toHaveLength(3));
    await userEvent.selectOptions(home(), '18 Elm Street');
    mocks.save.mockResolvedValueOnce({ saved: true, id: 'rosa' });
    await pressButton('Save', dialog());
    await waitFor(() =>
      expect(mocks.load).toHaveBeenCalledExactlyOnceWith(
        `/applications?${query}applicant=rosa&notice=saved`,
      ),
    );
  });

  it('keeps what was typed when it can’t be saved', async () => {
    show('SUBMITTED');
    await press('Edit application');
    await userEvent.type(field('Full name'), ' Reed');
    mocks.save.mockResolvedValueOnce({
      ...{ problems: {}, message: 'This application is gone. Reload the page.' },
    });
    await pressButton('Save', dialog());
    expect(await screen.findByText('This application is gone. Reload the page.')).toBeTruthy();
    mocks.save.mockRejectedValueOnce(new Error('offline'));
    await pressButton('Save', dialog());
    expect(await screen.findByText('The application could not be saved. Try again.')).toBeTruthy();
    expect(field('Full name').value).toBe('Rosa Lind Reed');
    expect(mocks.load).not.toHaveBeenCalled();
  });
});

describe('a decision on an application', () => {
  const quiet = 'They get no email.';
  const kept = `${quiet} Rosa Lind stays in Tenants.`;
  const withdraw = ['Mark as withdrawn', 'Mark Rosa Lind as withdrawn?'];
  const undo = ['Undo approval', 'Undo the approval of Rosa Lind?'];
  const reopen = ['Reopen', 'Reopen Rosa Lind’s application?'];
  const letter = 'They were emailed that they were declined. Let them know.';

  it.each([
    ['SUBMITTED', ['Mark as withdrawn']],
    ['SCREENING', ['Mark as withdrawn']],
    ['REVIEW', ['Mark as withdrawn']],
    ['APPROVED', ['Undo approval', 'Mark as withdrawn']],
    ['DECLINED', ['Reopen']],
    ['WITHDRAWN', ['Reopen']],
  ] as const)('can be taken back or replaced once it is %s', async (status, turns) => {
    show(status);
    await userEvent.click(screen.getByRole('button', { name: 'More about Rosa Lind' }));
    expect(
      [...document.querySelectorAll('.row-menu-panel button')].map(
        ({ textContent }) => textContent,
      ),
    ).toEqual(['Edit application', ...turns, 'Delete application']);
  });

  it.each([
    ['REVIEW', {}, withdraw, quiet, 'withdrawn'],
    ['APPROVED', { isTenant: true }, withdraw, kept, 'withdrawn'],
    ['APPROVED', {}, undo, quiet, 'undone'],
    ['APPROVED', { isTenant: true }, undo, kept, 'undone'],
    ['DECLINED', {}, reopen, quiet, 'reopened'],
    ['DECLINED', { told: true }, reopen, letter, 'reopened'],
    ['WITHDRAWN', {}, reopen, quiet, 'reopened'],
  ] as const)(
    'of somebody who is %s asks first (%o, %o)',
    async (status, over, [label, title], says, notice) => {
      const run = { withdrawn: mocks.withdraw, undone: mocks.choose, reopened: mocks.reopen }[
        notice
      ];
      show(status, over);
      await press(label);
      expect(asks()).toEqual([title, says]);
      expect(answers()).toEqual(['Cancel', label]);
      expect(run).not.toHaveBeenCalled();
      // Somebody else was quicker.
      run.mockResolvedValueOnce({ problems: {}, message: 'This was decided already.' });
      await pressButton(label, dialog());
      expect(await within(dialog()).findByText('This was decided already.')).toBeTruthy();
      expect(mocks.load).not.toHaveBeenCalled();
      run.mockResolvedValueOnce({ saved: true });
      await pressButton(label, dialog());
      await waitFor(() => expect(mocks.load).toHaveBeenCalledExactlyOnceWith(shown(notice)));
      expect(run.mock.lastCall).toEqual(notice === 'undone' ? ['rosa', false] : ['rosa']);
      for (const one of [mocks.withdraw, mocks.choose, mocks.reopen])
        if (one !== run) expect(one).not.toHaveBeenCalled();
    },
  );

  it('stays as it is when nobody confirms it', async () => {
    show('SUBMITTED');
    await press('Mark as withdrawn');
    await pressButton('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.withdraw).not.toHaveBeenCalled();
    const menu = screen.getByRole('button', { name: 'More about Rosa Lind' });
    await waitFor(() => expect(document.activeElement).toBe(menu));
  });
});

describe('an application that was entered by mistake', () => {
  it('is deleted after a question that names what goes with it', async () => {
    const gone = ['2 screening reports', 'their invitation'];
    mocks.removal.mockResolvedValue({ kept: null, gone });
    mocks.erase.mockResolvedValue({ deleted: true });
    show('REVIEW');
    await press('Delete application');
    await screen.findByRole('dialog');
    expect(asks()).toEqual([
      'Delete Rosa Lind’s application?',
      'This also deletes 2 screening reports and their invitation. It can’t be undone.',
    ]);
    expect(answers()).toEqual(['Cancel', 'Delete application']);
    await pressButton('Delete application', dialog());
    // There is nobody to show any more.
    await waitFor(() => expect(mocks.load).toHaveBeenCalledExactlyOnceWith(shown('deleted', '')));
    expect(mocks.removal).toHaveBeenCalledExactlyOnceWith('rosa');
    expect(mocks.erase).toHaveBeenCalledExactlyOnceWith('rosa', gone);
  });

  it.each([
    ['letter', 'They were emailed that they were declined, so it stays on record.'],
    ['tenant', 'It is linked to a tenant. Undo the approval first.'],
  ])('stays while there is a %s', async (kept, why) => {
    mocks.removal.mockResolvedValue({ kept, gone: ['1 screening report'] });
    show('DECLINED');
    await press('Delete application');
    await screen.findByRole('dialog');
    expect(asks()).toEqual(['Rosa Lind’s application can’t be deleted', why]);
    expect(answers()).toEqual(['Close']);
    await userEvent.click(within(dialog()).getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(mocks.erase).not.toHaveBeenCalled();
  });
});
