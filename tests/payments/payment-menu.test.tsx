// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Answer = (...given: never[]) => Promise<unknown>;
const mocks = vi.hoisted(() => ({
  save: vi.fn<Answer>(),
  remove: vi.fn<Answer>(),
  refund: vi.fn<(paymentId: string, refundId: string | null, data: FormData) => Promise<unknown>>(),
  removeRefund: vi.fn<Answer>(),
  fee: vi.fn<(paymentId: string) => Promise<number>>(),
  returned: vi.fn<(paymentId: string, data: FormData) => Promise<unknown>>(),
  undo: vi.fn<Answer>(),
  leases: vi.fn<Answer>(),
  move: vi.fn<(paymentId: string, data: FormData) => Promise<unknown>>(),
  note: vi.fn<(paymentId: string, data: FormData) => Promise<unknown>>(),
  settle: vi.fn<Answer>(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }),
  usePathname: () => '/payments',
}));
vi.mock('@/app/(manager)/payments/actions', () => ({
  savePaymentAction: mocks.save,
  removePaymentAction: mocks.remove,
  saveRefundAction: mocks.refund,
  removeRefundAction: mocks.removeRefund,
  returnFeeAction: mocks.fee,
  saveReturnAction: mocks.returned,
  undoReturnAction: mocks.undo,
  leasesToMoveToAction: mocks.leases,
  movePaymentAction: mocks.move,
  savePaymentNoteAction: mocks.note,
  settlePaymentAction: mocks.settle,
}));

import { PaymentHistory } from '@/components/payments/PaymentHistory';
import { RefundPayment } from '@/components/payments/RecordPayment';
import { ToastProvider } from '@/components/ui';
import type { LedgerPayment } from '@/lib/ledger';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';
import { line } from '../support/line';
import { check, on, online, shown, wentBack } from './shown';

const paidUp = { id: 'dana', balanceCents: 0, active: true };
const all = { applied: { p1: 185_000, p2: 185_000 } };
type Made = Parameters<typeof shown>[1];

const history = (payments: LedgerPayment[], lease = paidUp, made: Made = all) =>
  render(
    <ToastProvider>
      <PaymentHistory heading="Dana" payments={shown(payments, made)} lease={lease} open />
    </ToastProvider>,
  );
const menu = () => screen.getByRole('button', { name: /^More about / });
const entries = () =>
  [...document.querySelectorAll('.row-menu-panel button')].map(({ textContent }) => textContent);
/** Opens the form behind an entry of the only menu there is. */
async function choose(entry: string) {
  await userEvent.click(menu());
  await userEvent.click(screen.getByRole('button', { name: entry }));
}

const dialog = (name: string | RegExp = /./) => screen.getByRole('dialog', { name });
const box = (name: string | RegExp) =>
  within(dialog()).getByRole<HTMLInputElement>('textbox', { name });
const date = (name: string) => within(dialog()).getByLabelText<HTMLInputElement>(name);
const way = (name: string) => within(dialog()).getByRole<HTMLInputElement>('radio', { name });
const type = (field: HTMLInputElement, value: string) =>
  fireEvent.change(field, { target: { value } });
const press = (name: string) => pressButton(name, dialog());
const hint = () => within(dialog()).queryByText(/^(Leaves|Plus) /)?.textContent ?? null;
const gone = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
const sent = (data: FormData) => Object.fromEntries(data);
const KEY = expect.stringMatching(/^[0-9a-f]{24}$/);

beforeEach(() => {
  vi.resetAllMocks();
  for (const save of [mocks.save, mocks.refund, mocks.returned, mocks.move, mocks.note])
    save.mockResolvedValue({ saved: true });
  for (const end of [mocks.remove, mocks.removeRefund, mocks.undo]) end.mockResolvedValue({});
  mocks.fee.mockResolvedValue(0);
  mocks.leases.mockResolvedValue([]);
  browserParts();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 22, 21, 30) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('what can be done about a payment', () => {
  const returned = { status: 'FAILED', failure: 'returned' } as const;
  it.each<[string, LedgerPayment, string[]]>([
    ['a check', check(), ['Edit', 'Refund', 'Mark as returned', 'Change lease']],
    [
      'cash, which no bank takes back',
      check({ paidWith: 'CASH' }),
      ['Edit', 'Refund', 'Change lease'],
    ],
    [
      'a check that bounced',
      check({ ...returned, returnedOn: on('2026-12-09') }),
      ['Edit payment', 'Edit return', 'Change lease'],
    ],
    ['one that is gone altogether', check({ status: 'REFUNDED' }), ['Edit', 'Change lease']],
    [
      'a deposit from before the lease was entered',
      check({ providerReference: 'manual:dana:held' }),
      ['Edit', 'Refund'],
    ],
    ['an online payment', online(), ['Refund', 'Add note']],
    ['one with a note', online({ note: 'For two months' }), ['Refund', 'Edit note']],
    ['one that the bank refused', online(returned), ['Add note']],
    [
      'one that a manager said has arrived',
      online({ answeredByHand: true }),
      ['Refund', 'Mark as not received', 'Add note'],
    ],
    [
      'one that a manager said has not',
      online({ answeredByHand: true, status: 'FAILED' }),
      ['Mark as received', 'Add note'],
    ],
    ['what a deposit statement has settled', check({ depositReturnId: 'return' }), []],
  ])('%s', (_, payment, can) => {
    history([payment]);
    expect(entries()).toEqual(can);
    // Without anything to do there is no menu at all.
    expect(screen.queryAllByRole('button', { name: /^More about/ })).toHaveLength(can.length && 1);
  });
});

describe('the history of payments', () => {
  it('says what came in, and beneath it what went back', () => {
    const rent = check({ amountCents: 120_000 });
    const cash = wentBack(rent, 5_000, { refundNote: 'Paid twice' });
    const later = wentBack(rent, 60_000, {
      ...{ id: 'later', refundedAt: on('2026-12-12') },
      ...{ refundedWith: 'CHECK', refundNumber: '2051' },
    });
    history([rent, cash, later], paidUp, { applied: { p1: 100_000 } });
    expect(screen.getByText('Payment history (1 payment)')).toBeTruthy();
    const [item, ...more] = screen.getAllByRole('listitem');
    expect(more).toEqual([]);
    expect(within(item).getByText('$1,850.00')).toBeTruthy();
    // Credit is what is left of it and pays for nothing yet.
    expect(within(item).getByText('$200.00 credit')).toBeTruthy();
    expect(within(item).getByText(line('Dec 3, 2026 · Dropped off'))).toBeTruthy();
    const [first, second] = [...item.querySelectorAll('[class*="refund"]')];
    expect(first.textContent).toBe('Refund · Dec 12, 2026 · Check 2051−$600.00Edit');
    expect(second.textContent).toBe('Refund · Dec 10, 2026 · Cash · Paid twice−$50.00Edit');
  });

  it('is in view where one of them waits for an answer, and stays so once it has it', () => {
    const page = (payment: LedgerPayment) => (
      <ToastProvider>
        <PaymentHistory
          {...{ heading: 'Dana', payments: shown([payment], all), lease: paidUp }}
          open={false}
        />
      </ToastProvider>
    );
    const isOpen = () => document.querySelector('details')!.open;
    const sentOn = (day: string) => online({ status: 'PENDING', createdAt: on(day) });
    const { rerender } = render(page(sentOn('2026-12-20')));
    expect(isOpen()).toBe(false);
    // The bank has had its days.
    rerender(page(sentOn('2026-12-10')));
    expect(isOpen()).toBe(true);
    expect(screen.getByText(/No answer from the bank/)).toBeTruthy();
    rerender(page(online({ answeredByHand: true })));
    expect(screen.queryByText(/No answer from the bank/)).toBeNull();
    expect(isOpen()).toBe(true);
  });

  it('leaves what the provider gave back as it is', () => {
    const rent = online({ amountCents: 180_000 });
    history([rent, wentBack(rent, 5_000, { refundedWith: null })]);
    expect(screen.getByText(line('Refund · Dec 10, 2026 · Online'))).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Edit refund/ })).toBeNull();
  });

  it('says when a check came back, and why an online payment did', () => {
    const returned = { status: 'FAILED', failure: 'returned' } as const;
    history([check({ ...returned, returnedOn: on('2026-12-09') }), online(returned)]);
    const [bounced, reversed] = screen.getAllByRole('listitem');
    for (const item of [bounced, reversed]) expect(within(item).getByText('Returned')).toBeTruthy();
    expect(
      within(bounced).getByText(line('Dec 3, 2026 · Returned Dec 9, 2026 · Dropped off')),
    ).toBeTruthy();
    expect(within(reversed).getByText(line(/Dec 3, 2026 · Taken back by the bank$/))).toBeTruthy();
  });
});

describe('a refund', () => {
  it('of a check is written down with its day and how it went back', async () => {
    history([check()]);
    await choose('Refund');
    expect(dialog('Refund payment')).toBeTruthy();
    expect(within(dialog()).getByText('$1,850.00 · Check 1042 · Dec 3, 2026')).toBeTruthy();
    expect(within(dialog()).queryByRole('radio', { name: 'Online' })).toBeNull();
    expect(box('Amount').value).toBe('1,850.00');
    expect([date('Refunded').value, date('Refunded').max]).toEqual(['2026-12-22', '2026-12-22']);
    expect(hint()).toBe('Leaves $1,850.00 open');
    type(box('Amount'), '50');
    expect(hint()).toBe('Leaves $50.00 open');
    // More than there is left of it is nothing to work out.
    type(box('Amount'), '1,900');
    expect(hint()).toBeNull();
    type(box('Amount'), '50');
    await userEvent.click(way('Check'));
    await userEvent.type(box(/^Check number/), '2051');
    await userEvent.type(box(/^Note/), 'Paid twice');
    await press('Record refund');
    await gone();
    expect(mocks.refund).toHaveBeenCalledExactlyOnceWith('p1', null, expect.any(FormData));
    expect(sent(mocks.refund.mock.lastCall![2])).toEqual({
      ...{ key: KEY, amount: '50', date: '2026-12-22' },
      ...{ paidWith: 'CHECK', checkNumber: '2051', note: 'Paid twice' },
    });
    expect(screen.getByText('Refund recorded')).toBeTruthy();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('starts with what they have paid too much', async () => {
    const owes = { ...paidUp, balanceCents: -15_000 };
    history([check({ amountCents: 200_000 })], owes, all);
    await choose('Refund');
    expect(box('Amount').value).toBe('150.00');
    // Then they are even, and there is nothing to say.
    expect(hint()).toBeNull();
    type(box('Amount'), '100');
    expect(hint()).toBe('Leaves $50.00 credit');
  });

  it('says nothing about what it leaves once the lease is over', async () => {
    history([check()], { ...paidUp, active: false });
    await choose('Refund');
    expect(hint()).toBeNull();
  });

  it('of an online payment goes back the way it came, with its share of the card fee', async () => {
    history([online()]);
    await choose('Refund');
    expect(way('Online').checked).toBe(true);
    expect(hint()).toBe('Plus $53.65 card fee · Leaves $1,850.00 open');
    expect(within(dialog()).queryByLabelText('Refunded')).toBeNull();
    expect(within(dialog()).queryByRole('radio', { name: 'Check' })).toBeNull();
    type(box('Amount'), '925');
    expect(hint()).toBe('Plus $26.83 card fee · Leaves $925.00 open');
    await press('Send refund');
    await gone();
    expect(sent(mocks.refund.mock.lastCall![2])).toEqual({
      key: KEY,
      way: 'online',
      amount: '925',
    });
    expect(screen.getByText('Refund sent')).toBeTruthy();
  });

  it('of an online payment can go back by hand as well', async () => {
    history([online()]);
    await choose('Refund');
    await userEvent.click(way('Outside the app'));
    // Nobody gives a card fee back by hand.
    expect(hint()).toBe('Leaves $1,850.00 open');
    await userEvent.click(way('Zelle'));
    await press('Record refund');
    await gone();
    expect(sent(mocks.refund.mock.lastCall![2])).toMatchObject({
      ...{ way: 'outside', amount: '1,850.00', date: '2026-12-22', paidWith: 'ZELLE' },
    });
  });

  it('that is turned down stays open, and is asked for anew', async () => {
    history([online()]);
    await choose('Refund');
    const why = 'The refund didn’t go through.';
    mocks.refund.mockResolvedValueOnce({ problems: {}, message: why });
    await press('Send refund');
    await within(dialog()).findByText(why);
    mocks.refund.mockResolvedValueOnce({ problems: { amount: 'There is only $5.00 of it left.' } });
    await press('Send refund');
    await within(dialog()).findByText('There is only $5.00 of it left.');
    await waitFor(() => expect(document.activeElement).toBe(box('Amount')));
    // Where nobody knows how it ended, it is the same refund again: money goes back once.
    mocks.refund.mockRejectedValueOnce(new Error('Connection lost'));
    await press('Send refund');
    await within(dialog()).findByText('The refund could not be saved. Try again.');
    type(box('Amount'), '1,850');
    await press('Send refund');
    await gone();
    const keys = mocks.refund.mock.calls.map(([, , data]) => data.get('key'));
    expect(new Set(keys).size).toBe(3);
    expect(keys[3]).toBe(keys[2]);
  });

  it('is put right beneath its payment', async () => {
    const rent = check({ amountCents: 180_000 });
    const cash = wentBack(rent, 5_000, { refundNote: 'Paid twice' });
    history([rent, cash], { ...paidUp, balanceCents: 5_000 });
    const edit = screen.getByRole('button', { name: 'Edit refund, Dec 10, 2026' });
    await userEvent.click(edit);
    expect(dialog('Edit refund')).toBeTruthy();
    expect([box('Amount').value, date('Refunded').value]).toEqual(['50.00', '2026-12-10']);
    expect([way('Cash').checked, box(/^Note/).value]).toEqual([true, 'Paid twice']);
    expect(hint()).toBe('Leaves $50.00 open');
    // All that came in can go back, and not a cent more.
    type(box('Amount'), '1,850');
    expect(hint()).toBe('Leaves $1,850.00 open');
    type(box('Amount'), '1,850.01');
    expect(hint()).toBeNull();
    type(box('Amount'), '60');
    await press('Save');
    await gone();
    expect(mocks.refund).toHaveBeenCalledExactlyOnceWith('p1', cash.id, expect.any(FormData));
    expect(sent(mocks.refund.mock.lastCall![2])).toMatchObject({ amount: '60', paidWith: 'CASH' });
    expect(screen.getByText('Refund saved')).toBeTruthy();
    expect(document.activeElement).toBe(edit);
  });

  it('that was made by hand stays one, also of an online payment', async () => {
    const rent = online({ amountCents: 180_000 });
    history([rent, wentBack(rent, 5_000)]);
    await userEvent.click(screen.getByRole('button', { name: /^Edit refund/ }));
    expect(within(dialog()).queryByRole('radio', { name: 'Online' })).toBeNull();
    expect(way('Cash').checked).toBe(true);
    await press('Save');
    await gone();
    expect(mocks.refund.mock.lastCall![2].has('way')).toBe(false);
  });

  it('that never was one is taken off, or it says why it can’t be', async () => {
    const rent = check({ amountCents: 180_000 });
    const cash = wentBack(rent, 5_000);
    history([rent, cash]);
    await userEvent.click(screen.getByRole('button', { name: /^Edit refund/ }));
    const confirm = async () => {
      await pressButton('Remove', dialog('Edit refund'));
      await pressButton('Remove', dialog('Remove this refund?'));
    };
    const why = 'This is on the deposit statement. Reopen it to change this.';
    mocks.removeRefund.mockResolvedValueOnce({ message: why });
    await confirm();
    await within(dialog('Edit refund')).findByText(why);
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    expect(mocks.refresh).not.toHaveBeenCalled();
    await confirm();
    await gone();
    expect(mocks.removeRefund).toHaveBeenLastCalledWith(cash.id);
    expect(screen.getByText('Refund removed')).toBeTruthy();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('is asked for by an address, which stops asking for it', async () => {
    window.history.replaceState(null, '', '/payments?month=2026-12&refund=p1');
    const [payment] = shown([check()], all);
    const page = () => (
      <ToastProvider>
        <RefundPayment payment={payment} lease={paidUp} />
      </ToastProvider>
    );
    render(page());
    await press('Cancel');
    await gone();
    expect(window.location.search).toBe('?month=2026-12');
    window.history.replaceState(null, '', '/payments');
  });
});

describe('a payment that came back', () => {
  it('is owed again, with what the lease asks for that', async () => {
    mocks.fee.mockResolvedValue(3_500);
    history([check()]);
    await choose('Mark as returned');
    expect(dialog('Returned payment')).toBeTruthy();
    expect(date('Returned').value).toBe('2026-12-22');
    await waitFor(() => expect(box(/^Fee/).value).toBe('35.00'));
    expect(mocks.fee).toHaveBeenCalledExactlyOnceWith('p1');
    expect(hint()).toBe('Leaves $1,885.00 open');
    type(date('Returned'), '2026-12-09');
    await press('Record return');
    await gone();
    expect(mocks.returned).toHaveBeenCalledExactlyOnceWith('p1', expect.any(FormData));
    expect(sent(mocks.returned.mock.lastCall![1])).toEqual({ date: '2026-12-09', fee: '35.00' });
    expect(screen.getByText('Return recorded')).toBeTruthy();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('keeps the fee that was typed before the lease was asked', async () => {
    const { promise, resolve: answer } = Promise.withResolvers<number>();
    mocks.fee.mockReturnValue(promise);
    history([check()]);
    await choose('Mark as returned');
    type(box(/^Fee/), '20');
    answer(3_500);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(box(/^Fee/).value).toBe('20');
    // No fee is one, too.
    type(box(/^Fee/), '');
    expect(hint()).toBe('Leaves $1,850.00 open');
    expect(box(/^Fee/).value).toBe('');
  });

  it('asks for a fee without the lease saying one, or without its answer', async () => {
    mocks.fee.mockRejectedValue(new Error('Connection lost'));
    history([check()]);
    await choose('Mark as returned');
    await waitFor(() => expect(mocks.fee).toHaveBeenCalled());
    expect(box(/^Fee/).value).toBe('');
    mocks.returned.mockResolvedValueOnce({ problems: { fee: 'Enter an amount, like 35.00.' } });
    type(box(/^Fee/), 'free');
    await press('Record return');
    await within(dialog()).findByText('Enter an amount, like 35.00.');
    await waitFor(() => expect(document.activeElement).toBe(box(/^Fee/)));
  });

  it('is put right, or undone', async () => {
    const bounced = check({ status: 'FAILED', failure: 'returned', returnedOn: on('2026-12-09') });
    const owes = { ...paidUp, balanceCents: 188_500 };
    history([bounced], owes, { fees: { p1: 3_500 } });
    await choose('Edit return');
    expect(dialog('Edit return')).toBeTruthy();
    expect([date('Returned').value, box(/^Fee/).value]).toEqual(['2026-12-09', '35.00']);
    expect(mocks.fee).not.toHaveBeenCalled();
    expect(hint()).toBe('Leaves $1,885.00 open');
    type(box(/^Fee/), '25');
    expect(hint()).toBe('Leaves $1,875.00 open');
    await pressButton('Undo', dialog('Edit return'));
    const question = dialog('Undo this return?');
    expect(within(question).getByText('The $35.00 fee is removed as well.')).toBeTruthy();
    await pressButton('Undo', question);
    await gone();
    expect(mocks.undo).toHaveBeenCalledExactlyOnceWith('p1');
    expect(mocks.returned).not.toHaveBeenCalled();
    expect(screen.getByText('Payment marked as received')).toBeTruthy();
  });
});

describe('a payment on the wrong lease', () => {
  const omar = { id: 'omar', label: 'Omar Owes · Unit 3', active: true };
  const abel = { id: 'abel', label: 'Abel Young · Unit 6', active: false };
  const lease = () => within(dialog()).getByRole<HTMLSelectElement>('combobox', { name: 'Lease' });

  it('goes to the right one', async () => {
    mocks.leases.mockResolvedValue([omar, abel]);
    history([check()]);
    await choose('Change lease');
    expect(mocks.leases).toHaveBeenCalledExactlyOnceWith('p1');
    await within(dialog('Change lease')).findByRole('option', { name: omar.label });
    expect(lease().value).toBe('');
    expect(
      within(within(dialog()).getByRole('group', { name: 'Ended leases' })).getAllByRole('option'),
    ).toHaveLength(1);
    mocks.move.mockResolvedValueOnce({ problems: { leaseId: 'Choose a lease.' } });
    await press('Save');
    await within(dialog()).findByText('Choose a lease.');
    fireEvent.change(lease(), { target: { value: 'omar' } });
    expect(
      within(dialog()).queryByText('Choose a lease.', { selector: '.field-error' }),
    ).toBeNull();
    await press('Save');
    await gone();
    expect(sent(mocks.move.mock.lastCall![1])).toEqual({ leaseId: 'omar' });
    expect(screen.getByText('Payment moved to Omar Owes · Unit 3')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Open' }).getAttribute('href')).toBe(
      '/leases/omar/ledger',
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('says first what rent it adds there', async () => {
    mocks.leases.mockResolvedValue([omar, abel]);
    mocks.move.mockResolvedValueOnce({
      adds: { from: '2026-10', until: '2026-11', cents: 370_000 },
    });
    history([check()]);
    await choose('Change lease');
    await within(dialog()).findByRole('option', { name: omar.label });
    fireEvent.change(lease(), { target: { value: 'omar' } });
    await press('Save');
    await within(dialog()).findByText(/^Also adds rent for October/);
    expect(dialog().textContent).toContain('$3,700.00');
    // Another lease can add something else.
    fireEvent.change(lease(), { target: { value: 'abel' } });
    expect(within(dialog()).queryByText(/^Also adds rent/)).toBeNull();
    fireEvent.change(lease(), { target: { value: 'omar' } });
    mocks.move.mockResolvedValueOnce({
      adds: { from: '2026-10', until: '2026-11', cents: 370_000 },
    });
    await press('Save');
    await press('Add rent and save');
    await gone();
    expect(sent(mocks.move.mock.lastCall![1])).toEqual({ leaseId: 'omar', addsFrom: '2026-10' });
  });

  it('has nowhere to go, or doesn’t know where', async () => {
    history([check()]);
    await choose('Change lease');
    await within(dialog()).findByRole('option', { name: 'No other leases' });
    expect(dialog().querySelector('.field-error')).toBeNull();
    await press('Cancel');
    await gone();
    expect(document.activeElement).toBe(menu());
    mocks.leases.mockRejectedValueOnce(new Error('Connection lost'));
    await choose('Change lease');
    await within(dialog()).findByText('The leases could not be loaded. Try again.');
  });
});

describe('what a manager says about an online payment', () => {
  it('is kept with it', async () => {
    history([online({ note: 'For two months' })]);
    await choose('Edit note');
    expect(dialog('Edit note')).toBeTruthy();
    expect(box('Note').value).toBe('For two months');
    type(box('Note'), 'For December');
    await press('Save');
    await gone();
    expect(mocks.note).toHaveBeenCalledExactlyOnceWith('p2', expect.any(FormData));
    expect(sent(mocks.note.mock.lastCall![1])).toEqual({ note: 'For December' });
    expect(screen.getByText('Note saved')).toBeTruthy();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it.each([
    ['Mark as not received', 'Not received', { status: 'SUCCEEDED' }, false],
    ['Mark as received', 'Received', { status: 'FAILED' }, true],
  ] as const)('can be taken back: %s', async (entry, answer, status, received) => {
    mocks.settle.mockResolvedValue({ result: 'Payment settled' });
    history([online({ ...status, answeredByHand: true })]);
    await choose(entry);
    const question = dialog('Did this payment arrive?');
    // What was said before is no answer to that any more.
    expect(
      within(question)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label') ?? button.textContent),
    ).toEqual(['Close', 'Cancel', answer]);
    await pressButton(answer, question);
    await gone();
    expect(mocks.settle).toHaveBeenCalledExactlyOnceWith('p2', received);
  });
});
