// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  papers: vi.fn(),
  signed: vi.fn(),
  past: vi.fn(),
  add: vi.fn(),
  done: vi.fn(),
  cancel: vi.fn(),
  send: vi.fn<(url: string, init: { body: FormData }) => Promise<unknown>>(),
}));
vi.mock('@/app/(manager)/properties/home-actions', () => ({ addTenantsAction: mocks.add }));
vi.mock('@/app/(manager)/leases/paper-actions', () => ({
  loadPapersAction: mocks.papers,
  signedOnPaperAction: mocks.signed,
  addPastLeaseAction: mocks.past,
}));

import { UploadForm } from '@/components/homes/UploadForm';
import { ToastProvider } from '@/components/ui';
import type { HomePapers, OpenLease } from '@/lib/leases/paper';
import { home, vacant } from './sample';

const alex = { id: 'alex', name: 'Alex Rivera' };
const sam = { id: 'sam', name: 'Sam Cole' };
const file = { id: 'paper', name: 'Lease.pdf' };
const lease = (over: Partial<OpenLease> = {}): OpenLease => ({
  id: 'lease-1',
  tenants: [alex],
  from: '2026-01-01',
  to: '2026-12-31',
  signed: true,
  files: [file],
  ...over,
});
const none: HomePapers = { current: null, next: null, draft: null, terms: null };
/** Alex and Sam live here until the end of the year. December is paid. */
const rented: HomePapers = {
  ...none,
  current: lease({ tenants: [alex, sam] }),
  terms: {
    tenants: [alex, sam],
    startDate: '2027-01-01',
    rent: '1850',
    rentDueDay: 1,
    deposit: '1500',
    lateFee: '75',
    graceDays: 4,
    settledUntil: '2026-12-31',
  },
};
const pdf = new File(['%PDF'], 'Signed lease.pdf', { type: 'application/pdf' });

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date('2026-12-24T12:00:00'), toFake: ['Date'] });
  vi.stubGlobal('fetch', mocks.send);
  mocks.add.mockResolvedValue({ saved: true, leaseId: 'new', emails: [] });
  mocks.past.mockResolvedValue({ saved: true, leaseId: 'old' });
  mocks.signed.mockResolvedValue({ saved: true });
  mocks.send.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function show(papers: HomePapers, at = papers.current ? home('2a') : vacant('1b')) {
  mocks.papers.mockResolvedValue(papers);
  render(
    <ToastProvider>
      <UploadForm home={at} email done={mocks.done} cancel={mocks.cancel} />
    </ToastProvider>,
  );
  await screen.findByRole('radiogroup', { name: 'Which lease' });
}
const field = (name: string | RegExp) => screen.getByLabelText<HTMLInputElement>(name);
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));
const kinds = () =>
  screen
    .getAllByRole<HTMLInputElement>('radio')
    .map((radio) => `${radio.closest('label')!.textContent}${radio.checked ? '*' : ''}`);
const choose = (...files: File[]) => userEvent.upload(field(/^(Upload lease|Add a file)$/), files);
const date = async (name: string | RegExp, value: string) => {
  await userEvent.clear(field(name));
  await userEvent.type(field(name), value);
};
const sent = (action: typeof mocks.add) => {
  const [of, data] = action.mock.lastCall! as [string, FormData];
  const which = screen.queryAllByRole<HTMLInputElement>('radio')[0]?.name;
  const keys = [...data.keys()].filter((key) => key !== which);
  return { of, ...Object.fromEntries(keys.map((key) => [key, data.getAll(key)])) };
};
const uploads = () =>
  mocks.send.mock.calls.map(([, { body }]) => [
    body.get('targetId'),
    (body.get('file') as File).name,
  ]);
const view = () => screen.getByRole('link', { name: 'View' }).getAttribute('href');

describe('a lease that is uploaded', () => {
  it('is the first of a vacant home, with everything it says', async () => {
    await show(none);
    expect(mocks.papers).toHaveBeenCalledWith('1b');
    expect(kinds()).toEqual(['New*', 'Past']);
    // Its file comes before anything has to be typed.
    const fields = [...document.querySelectorAll('form input:not([type="radio"])')];
    expect(fields[0]).toBe(field('Upload lease'));
    await choose(pdf);
    await userEvent.type(field('Name'), 'Dana Whitfield');
    await date('Starts', '2027-02-01');
    await date('Ends', '2028-01-31');
    await press('Save lease');
    await waitFor(() => expect(mocks.done).toHaveBeenCalledOnce());
    expect(sent(mocks.add)).toMatchObject({
      of: '1b',
      name: ['Dana Whitfield'],
      startDate: ['2027-02-01'],
      endDate: ['2028-01-31'],
      monthlyRent: ['1850'],
      depositPaid: ['on'],
    });
    expect(sent(mocks.add)).not.toHaveProperty('tenant');
    expect(uploads()).toEqual([['new', 'Signed lease.pdf']]);
    expect(screen.getByText('Lease saved')).toBeTruthy();
    expect(view()).toBe('/leases/new');
  });

  it('is the next one of whoever lives there, and begins with what they have', async () => {
    await show(rented);
    expect(kinds()).toEqual(['Current', 'Next*', 'Past']);
    expect(field('Starts').value).toBe('2027-01-01');
    // The paper says until when.
    expect(field('Ends').value).toBe('');
    expect(field('Late after').value).toBe('4');
    expect(screen.queryByLabelText('Name')).toBeNull();
    // Their deposit is here already.
    expect(screen.queryByLabelText('Deposit paid')).toBeNull();
    await date('Ends', '2027-12-31');
    await userEvent.clear(field('Each month'));
    await userEvent.type(field('Each month'), '1900');
    await press('Save lease');
    await waitFor(() => expect(mocks.done).toHaveBeenCalledOnce());
    expect(sent(mocks.add)).toEqual({
      of: '2a',
      tenant: ['alex', 'sam'],
      startDate: ['2027-01-01'],
      endDate: ['2027-12-31'],
      goesOn: ['on'],
      monthlyRent: ['1900'],
      rentDueDay: ['1'],
      deposit: ['1500'],
      lateFee: ['75'],
      graceDays: ['4'],
    });
    // It can be saved now, and the file added later.
    expect(uploads()).toEqual([]);
  });

  it('takes over after the rent that is settled, also where that was paid ahead', async () => {
    await show({
      ...rented,
      terms: { ...rented.terms!, startDate: '2026-11-01', settledUntil: '2026-11-30' },
    });
    const charged = () =>
      [...screen.getByLabelText<HTMLSelectElement>('Charge rent from').options].map(
        ({ text, selected }) => `${text}${selected ? '*' : ''}`,
      );
    expect(charged()).toEqual(['Jan 1, 2027', 'Dec 1 · $1,850 due*']);
    cleanup();
    await show({
      ...rented,
      terms: { ...rented.terms!, startDate: '2026-11-01', settledUntil: '2027-02-28' },
    });
    expect(charged()).toEqual(['Mar 1, 2027*']);
    // For somebody else everything before the next rent was settled without the app.
    await press('Remove Alex Rivera');
    await press('Remove Sam Cole');
    expect(charged()).toEqual(['Jan 1, 2027*', 'Dec 1 · $1,850 due', 'Nov 1 · $3,700 due']);
  });

  it('can leave one of them out, and take somebody new', async () => {
    await show(rented);
    await press('Remove Sam Cole');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Another tenant' }));
    await press('Another tenant');
    const row = () => within(screen.getByRole('group', { name: 'Tenant 2' }));
    expect(document.activeElement).toBe(row().getByLabelText('Name'));
    await userEvent.type(row().getByLabelText('Name'), 'Kim Cole');
    await userEvent.type(row().getByLabelText('Email'), 'kim@example.com');
    await userEvent.click(field('Email them a login'));
    // Sam is one press away, and Kim stays.
    await press('Sam Cole');
    expect(screen.getByRole('group', { name: 'Tenant 3' })).toBeTruthy();
    await press('Remove Alex Rivera');
    await press('Save lease');
    await waitFor(() => expect(mocks.done).toHaveBeenCalled());
    expect(sent(mocks.add)).toMatchObject({ tenant: ['sam'], name: ['Kim Cole'], login: ['on'] });
  });

  it('always has somebody on it', async () => {
    await show(rented);
    await press('Remove Alex Rivera');
    await press('Remove Sam Cole');
    expect(document.activeElement).toBe(field('Name'));
    expect(screen.getByLabelText('Deposit paid')).toBeTruthy();
    // The empty row goes when one of them is put back.
    await press('Alex Rivera');
    expect(screen.queryByLabelText('Name')).toBeNull();
  });

  it('can be the copy of one that runs, and nothing else is asked then', async () => {
    await show({ ...rented, current: lease({ files: [] }) });
    expect(kinds()).toEqual(['Current*', 'Next', 'Past']);
    expect(screen.getByRole('heading', { name: 'Alex Rivera' })).toBeTruthy();
    expect(screen.getByText('Jan 1, 2026 – Dec 31, 2026')).toBeTruthy();
    expect(screen.queryByLabelText(/^Signed on/)).toBeNull();
    await press('Save lease');
    expect(await screen.findByText('Choose a file.')).toBeTruthy();
    expect(document.activeElement).toBe(field('Upload lease'));
    await choose(pdf);
    await press('Save lease');
    await waitFor(() => expect(mocks.done).toHaveBeenCalledOnce());
    // Everybody has signed it here: that stays as it is.
    expect(mocks.signed).not.toHaveBeenCalled();
    expect(uploads()).toEqual([['lease-1', 'Signed lease.pdf']]);
  });

  it('counts as signed with the file or with the day', async () => {
    const open = { ...rented, current: lease({ signed: false, to: null }) };
    await show(open);
    expect(screen.getByText('Since Jan 1, 2026')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Lease.pdf' })).toBeTruthy();
    await press('Save lease');
    expect(await screen.findByText('Choose a file or a day.')).toBeTruthy();
    await date(/^Signed on/, '2026-12-20');
    await press('Save lease');
    await waitFor(() => expect(mocks.done).toHaveBeenCalledOnce());
    expect(sent(mocks.signed)).toMatchObject({ of: 'lease-1', signedOn: ['2026-12-20'] });
    cleanup();

    mocks.signed.mockResolvedValueOnce({ problems: { signedOn: 'This date is in the future.' } });
    await show(open);
    await choose(pdf);
    await press('Save lease');
    expect(await screen.findByText('This date is in the future.')).toBeTruthy();
    expect(uploads()).toEqual([]);
  });

  it('stays open with the file that did not go up', async () => {
    await show({ ...rented, current: lease({ files: [] }) });
    mocks.send
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, json: async () => ({ error: 'This file is damaged.' }) });
    await choose(pdf, new File(['2'], 'Page 2.jpg'));
    await press('Save lease');
    expect(await screen.findByText('This file is damaged.')).toBeTruthy();
    expect(screen.getAllByRole('img', { name: 'Uploaded' })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Remove Signed lease.pdf' })).toBeNull();
    expect(mocks.done).not.toHaveBeenCalled();
    await waitFor(() => screen.getByRole('button', { name: 'Save lease' }));
    await press('Save lease');
    await waitFor(() => expect(mocks.done).toHaveBeenCalledOnce());
    // Only what was missing goes up again.
    expect(uploads().map(([, name]) => name)).toEqual([
      'Signed lease.pdf',
      'Page 2.jpg',
      'Page 2.jpg',
    ]);
  });

  it('is the draft that was printed, or another one', async () => {
    const draft = lease({
      id: 'draft',
      from: '2027-01-01',
      to: '2027-12-31',
      signed: false,
      files: [],
    });
    await show({ ...none, draft });
    expect(kinds()).toEqual(['New*', 'Past']);
    expect(screen.getByText('Draft · Jan 1, 2027 – Dec 31, 2027')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toBe(
      '/leases/new?draft=draft',
    );
    await choose(pdf);
    mocks.signed.mockResolvedValueOnce({
      problems: {},
      message: 'Finish this lease first. Choose the end date.',
    });
    await press('Save lease');
    expect(await screen.findByText('Finish this lease first. Choose the end date.')).toBeTruthy();
    expect(uploads()).toEqual([]);
    // The file stays when it is for another lease.
    await press('Another lease');
    expect(screen.getByText('Signed lease.pdf')).toBeTruthy();
    expect(field('Name')).toBeTruthy();
  });

  it('can be one that is over', async () => {
    await show(rented);
    await choose(pdf);
    await userEvent.click(field('Past'));
    expect(screen.getByText('Signed lease.pdf')).toBeTruthy();
    await userEvent.type(field('Name'), 'Kim Cole');
    await date('Starts', '2024-07-01');
    await date('Ends', '2025-06-30');
    // They left with its end, if nothing else is said.
    expect(field('Moved out').value).toBe('2025-06-30');
    await date('Moved out', '2025-08-15');
    await userEvent.type(field('Each month'), '1700');
    await press('Save lease');
    await waitFor(() => expect(mocks.done).toHaveBeenCalledOnce());
    expect(sent(mocks.past)).toMatchObject({
      of: '2a',
      name: ['Kim Cole'],
      startDate: ['2024-07-01'],
      endDate: ['2025-06-30'],
      leftOn: ['2025-08-15'],
      monthlyRent: ['1700'],
    });
    expect(uploads()).toEqual([['old', 'Signed lease.pdf']]);
    expect(view()).toBe('/leases/old');
  });

  it('can be the first one of whoever still lives there', async () => {
    await show(rented);
    await userEvent.click(field('Past'));
    expect(field('Moved out')).toBeTruthy();
    await press('Alex Rivera');
    expect(screen.queryByLabelText('Name')).toBeNull();
    expect(screen.queryByLabelText('Moved out')).toBeNull();
    mocks.past.mockResolvedValueOnce({
      problems: { startDate: 'Kim Cole’s lease ran from Jul 1, 2024 to Jun 30, 2025.' },
    });
    await press('Save lease');
    expect(await screen.findByText(/^Kim Cole’s lease ran/)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field('Starts')));
    expect(sent(mocks.past)).toMatchObject({ tenant: ['alex'] });
  });

  it('says when the leases could not be loaded', async () => {
    mocks.papers.mockRejectedValue(new Error('offline'));
    render(
      <ToastProvider>
        <UploadForm home={vacant('1b')} email done={mocks.done} cancel={mocks.cancel} />
      </ToastProvider>,
    );
    expect(await screen.findByText('The leases could not be loaded. Try again.')).toBeTruthy();
    await press('Cancel');
    expect(mocks.cancel).toHaveBeenCalledOnce();
  });
});
