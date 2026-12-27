// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act, type ReactElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  chargeFrom: vi.fn(),
  edit: vi.fn(),
  terminate: vi.fn(),
  removeNotice: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/app/(manager)/leases/ending-actions', () => ({
  removeNoticeAction: mocks.removeNotice,
}));
vi.mock('@/app/(manager)/leases/actions', () => ({
  chargeFromAction: mocks.chargeFrom,
  saveLeaseAction: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/[id]/actions', () => ({
  activateDetailLeaseAction: vi.fn(),
  editDetailTermsAction: mocks.edit,
  recordDetailNoticeAction: vi.fn(),
  terminateDetailLeaseAction: mocks.terminate,
}));

import {
  EditTermsForm,
  FormDisclosure,
  LeaseStatusActions,
  NoticeForm,
} from '@/app/(manager)/leases/LeaseForms';
import { RentStartButton, UnchargedRent } from '@/app/(manager)/leases/[id]/RentStart';
import { ToastProvider } from '@/components/ui';
import type { RentStart } from '@/lib/leases/monthly';
import { pressButton } from '../press';

const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
beforeEach(() => {
  vi.resetAllMocks();
  mocks.chargeFrom.mockResolvedValue({});
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 22, 19) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const start = (month: string, last: string | null, cents = 0): RentStart => ({
  month,
  due: day(`${month}-01`),
  until: null,
  adds: last ? { last: day(`${last}-01`), cents } : null,
});
const lease = { leaseId: 'l1', placeLabel: 'Maple Court · Unit 4B' };

describe('rent after the end date', () => {
  const starts = [
    start('2026-11', '2026-12', 370_000),
    start('2026-12', '2026-12', 185_000),
    start('2027-01', null),
  ];
  const open = async (name: string, months: RentStart[] = starts, goesOn = false) => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <RentStartButton {...lease} starts={months} kind={goesOn ? 'missing' : 'keep'} />
      </ToastProvider>,
    );
    await user.click(screen.getByRole('button', { name }));
    return { user, dialog: within(screen.getByRole('dialog')) };
  };

  it('starts again with this month, or with another one, and says what that adds', async () => {
    const { user, dialog } = await open('Keep month to month');
    const from = dialog.getByRole('combobox', { name: 'Rent from' }) as HTMLSelectElement;
    expect([...from.options].map(({ text }) => text)).toEqual([
      'November 2026',
      'December 2026',
      'January 2027',
    ]);
    expect(from.value).toBe('2026-12-01');
    expect(dialog.getByText('Adds $1,850.00 for December 2026')).toBeTruthy();
    await user.selectOptions(from, '2026-11-01');
    expect(dialog.getByText('Adds $3,700.00 for November – December 2026')).toBeTruthy();
    await user.selectOptions(from, '2027-01-01');
    expect(dialog.getByText('First rent due Jan 1, 2027')).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Keep month to month' }));
    await screen.findByText('Kept month to month');
    expect(mocks.chargeFrom).toHaveBeenCalledWith('l1', '2027-01-01');
    expect(mocks.refresh).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('starts from the beginning again after it was closed, and keeps a refusal in view', async () => {
    mocks.chargeFrom.mockResolvedValue({ message: 'This has changed. Reload the page.' });
    const { user, dialog } = await open('Keep month to month');
    await user.selectOptions(dialog.getByRole('combobox'), '2026-11-01');
    await user.click(dialog.getByRole('button', { name: 'Keep month to month' }));
    expect((await dialog.findByRole('alert')).textContent).toContain('Reload the page.');
    expect(mocks.refresh).not.toHaveBeenCalled();
    await pressButton('Cancel', screen.getByRole('dialog'));
    await user.click(screen.getByRole('button', { name: 'Keep month to month' }));
    const again = within(screen.getByRole('dialog'));
    expect(again.getByRole('combobox')).toHaveProperty('value', '2026-12-01');
    expect(again.queryByRole('alert')).toBeNull();
  });

  it('asks for nothing where there is one month to choose', async () => {
    const { dialog } = await open('Keep month to month', starts.slice(2));
    expect(dialog.queryByRole('combobox')).toBeNull();
    expect(dialog.getByText('First rent due Jan 1, 2027')).toBeTruthy();
  });

  it('adds all of what a lease was not charged for, unless a later month is chosen', async () => {
    const user = userEvent.setup();
    const missing = [
      start('2026-09', '2026-11', 555_000),
      start('2026-10', '2026-11', 370_000),
      start('2026-11', '2026-11', 185_000),
    ];
    render(
      <ToastProvider>
        <UnchargedRent {...lease} starts={missing} />
      </ToastProvider>,
    );
    expect(screen.getByText('September – November 2026').parentElement?.textContent).toBe(
      'September – November 2026 not charged',
    );
    await user.click(screen.getByRole('button', { name: 'Add rent' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Add missing rent?' }));
    expect(dialog.getByRole('combobox')).toHaveProperty('value', '2026-09-01');
    expect(dialog.getByText('Adds $5,550.00 for September – November 2026')).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Add rent' }));
    await screen.findByText('Rent added');
    expect(mocks.chargeFrom).toHaveBeenCalledWith('l1', '2026-09-01');
  });

  it('adds months from before the ledger began', async () => {
    const user = userEvent.setup();
    const before = [start('2026-10', '2026-11', 370_000), start('2026-11', '2026-11', 185_000)];
    render(
      <ToastProvider>
        <RentStartButton {...lease} starts={before} kind="earlier" />
      </ToastProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Add earlier rent' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Add earlier rent?' }));
    expect(dialog.getByText('Adds $3,700.00 for October – November 2026')).toBeTruthy();
    await user.selectOptions(dialog.getByRole('combobox', { name: 'Rent from' }), '2026-11-01');
    await user.click(dialog.getByRole('button', { name: 'Add rent' }));
    await screen.findByText('Rent added');
    expect(mocks.chargeFrom).toHaveBeenCalledWith('l1', '2026-11-01');
  });

  it('names the days where it is for the rest of a month', async () => {
    const rest = { month: '2026-11', due: day('2026-11-16'), until: day('2026-11-30') };
    const november: RentStart = { ...rest, adds: { last: rest.due, cents: 92_500 } };
    render(<UnchargedRent {...lease} starts={[november]} />);
    expect(screen.getByText('November 16 – 30, 2026').parentElement?.textContent).toBe(
      'November 16 – 30, 2026 not charged',
    );
    cleanup();
    const both = [
      { ...rest, adds: { last: day('2026-12-01'), cents: 277_500 } },
      start('2026-12', '2026-12', 185_000),
    ];
    const { user, dialog } = await open('Keep month to month', both);
    const from = dialog.getByRole('combobox', { name: 'Rent from' }) as HTMLSelectElement;
    expect([...from.options].map(({ text }) => text)).toEqual([
      'November 16 – 30, 2026',
      'December 2026',
    ]);
    await user.selectOptions(from, '2026-11-16');
    expect(dialog.getByText('Adds $2,775.00 for November – December 2026')).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Keep month to month' }));
    await waitFor(() => expect(mocks.chargeFrom).toHaveBeenCalledWith('l1', '2026-11-16'));
  });
});

describe('ending a lease', () => {
  const left = { value: '2026-11-30', min: '2025-12-01', max: '2026-12-23' };

  it('asks for the last day, and says what is wrong with it beside the field', async () => {
    mocks.terminate.mockResolvedValue({ errors: { left: 'This is before the lease started.' } });
    const user = userEvent.setup();
    render(<LeaseStatusActions {...lease} does="terminate" left={left} />);
    await user.click(screen.getByRole('button', { name: 'Terminate lease' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Terminate this lease?' }));
    expect(dialog.getByText(/Unpaid rent for later days comes off\./)).toBeTruthy();
    const field = dialog.getByLabelText('Last day') as HTMLInputElement;
    // It is tomorrow already on the server.
    expect([field.value, field.min, field.max]).toEqual(['2026-11-30', '2025-12-01', '2026-12-22']);
    fireEvent.change(field, { target: { value: '2026-12-15' } });
    await user.click(dialog.getByRole('button', { name: 'Terminate lease' }));
    await dialog.findByText('This is before the lease started.');
    const sent = mocks.terminate.mock.calls[0][1] as FormData;
    expect([sent.get('leaseId'), sent.get('left')]).toEqual(['l1', '2026-12-15']);
    expect(field.getAttribute('aria-invalid')).toBe('true');
  });

  it('asks for none before the lease began, or for a draft', async () => {
    const user = userEvent.setup();
    render(<LeaseStatusActions {...lease} does="terminate" left={null} />);
    await user.click(screen.getByRole('button', { name: 'Terminate lease' }));
    expect(screen.queryByLabelText('Last day')).toBeNull();
    // It has asked for no rent yet.
    expect(screen.queryByText(/Unpaid rent/)).toBeNull();
    cleanup();
    render(<LeaseStatusActions {...lease} does="discard" />);
    await user.click(screen.getByRole('button', { name: 'Discard draft' }));
    expect(screen.queryByLabelText('Last day')).toBeNull();
  });
});

describe('a notice', () => {
  const form = (dates: { noticeGivenAt: string; moveOutDate: string }) => (
    <ToastProvider>
      <FormDisclosure label="Update notice">
        <NoticeForm {...lease} {...dates} />
      </FormDisclosure>
    </ToastProvider>
  );
  const recorded = { noticeGivenAt: '2026-12-20', moveOutDate: '2027-01-31' };

  it('can be removed once there is one, and closes its form', async () => {
    mocks.removeNotice.mockResolvedValue({ saved: true });
    const user = userEvent.setup();
    const { rerender, container } = render(form({ noticeGivenAt: '', moveOutDate: '' }));
    await user.click(screen.getByText('Update notice'));
    expect(screen.queryByRole('button', { name: 'Remove notice' })).toBeNull();
    for (const dates of [recorded, { ...recorded, noticeGivenAt: '' }]) {
      rerender(form(dates));
      expect(screen.getByRole('button', { name: 'Remove notice' })).toBeTruthy();
    }
    await user.click(screen.getByRole('button', { name: 'Remove notice' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Remove this notice?' }));
    await user.click(dialog.getByRole('button', { name: 'Remove notice' }));
    expect(mocks.removeNotice).toHaveBeenCalledExactlyOnceWith('l1');
    await screen.findByText('Notice removed');
    expect(container.querySelector('details')!.open).toBe(false);
    expect(document.activeElement).toBe(screen.getByText('Update notice'));
    // The form is empty when it opens again.
    rerender(form({ noticeGivenAt: '', moveOutDate: '' }));
    const field = (name: string) => container.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
    expect([field('noticeGivenAt').value, field('moveOutDate').value]).toEqual(['', '']);
  });
});

describe('the terms of a lease without an end', () => {
  const values = {
    startDate: '2026-10-15',
    endDate: '2026-10-31',
    monthlyRent: '1850',
    deposit: '1850',
    lateFee: '75',
    graceDays: 5,
  };
  const end = () => document.querySelector<HTMLInputElement>('input[name="endDate"]')!;

  it('have no end date to fill in, and keep the first month closed where it starts', () => {
    render(<EditTermsForm leaseId="l1" values={values} monthlyDueDay={5} />);
    expect(screen.queryByLabelText('End date')).toBeNull();
    // Saving anything else leaves the dates that were signed.
    expect([end().type, end().value]).toEqual(['hidden', '2026-10-31']);
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-11-10' } });
    expect(end().value).toBe('2026-12-04');
    fireEvent.change(screen.getByLabelText('Start date'), { target: { value: '2026-10-15' } });
    expect(end().value).toBe('2026-10-31');
  });

  it('have one like before where it says something', () => {
    render(<EditTermsForm leaseId="l1" values={values} />);
    expect(screen.getByLabelText('End date')).toHaveProperty('value', '2026-10-31');
    expect(end().type).toBe('date');
  });
});

describe('typing before the page has loaded its script', () => {
  /** The page as it arrives, filled in, and then with its script. */
  const typedInto = async (form: ReactElement, typed: Record<string, string>) => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const page = document.body.appendChild(document.createElement('div'));
    page.innerHTML = renderToString(form);
    const field = (name: string) => page.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
    for (const [name, value] of Object.entries(typed)) field(name).value = value;
    const root = await act(async () => hydrateRoot(page, form));
    return {
      field,
      done: async () => {
        await act(async () => root.unmount());
        page.remove();
      },
    };
  };

  it('changes the terms of a lease', async () => {
    const values = {
      ...{ startDate: '2026-10-15', endDate: '2027-10-14', monthlyRent: '1850', deposit: '1850' },
      ...{ lateFee: '75', graceDays: 5 },
    };
    const { field, done } = await typedInto(<EditTermsForm leaseId="l1" values={values} />, {
      monthlyRent: '1900',
      graceDays: '3',
    });
    // Another change doesn't bring the old ones back.
    fireEvent.change(field('lateFee'), { target: { value: '60' } });
    expect(
      ['startDate', 'endDate', 'monthlyRent', 'deposit', 'lateFee', 'graceDays'].map(
        (name) => field(name).value,
      ),
    ).toEqual(['2026-10-15', '2027-10-14', '1900', '1850', '60', '3']);
    await done();
  });

  it('changes when a tenant gave notice', async () => {
    const { field, done } = await typedInto(
      <NoticeForm leaseId="l1" noticeGivenAt="2026-12-22" moveOutDate="" placeLabel="Oak 2" />,
      { noticeGivenAt: '2026-12-01' },
    );
    fireEvent.change(field('moveOutDate'), { target: { value: '2027-01-31' } });
    expect([field('noticeGivenAt').value, field('moveOutDate').value]).toEqual([
      '2026-12-01',
      '2027-01-31',
    ]);
    await done();
  });
});
