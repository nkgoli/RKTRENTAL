import { describe, expect, it } from 'vitest';
import { readComing, type LedgerPayment, type RentSchedule } from '@/lib/ledger/core';
import {
  endsSoon,
  noticeRecipients,
  rentDueSoon,
  rentTurnedLate,
  repairNews,
  type NoticeLedger,
  type NoticeTenant,
} from '@/lib/notifications/notices';

const day = (value: string) => new Date(`${value}T00:00:00Z`);
const at = (value: string) => new Date(`${value}T16:00:00Z`);

/** Rent of $1,850 on the 1st, with five days of grace. */
const terms: RentSchedule = {
  id: 'lease',
  startDate: day('2026-01-01'),
  endDate: day('2027-12-31'),
  monthlyRentCents: 185_000,
  lateFeeCents: 7_500,
  graceDays: 5,
  rentDueDay: 1,
  steps: null,
  extras: [],
  status: 'ACTIVE',
  term: 'FIXED',
  nextStart: null,
};
const charge = (
  due: string,
  over: Partial<NoticeLedger['charges'][number]> = {},
): NoticeLedger['charges'][number] => ({
  id: `${over.kind ?? 'RENT'} ${due}`,
  leaseId: 'lease',
  kind: 'RENT',
  amountCents: 185_000,
  dueDate: day(due),
  description: `rent:lease:${due.slice(0, 7)}`,
  createdAt: at(due),
  ...over,
});
const paid = (
  amountCents: number,
  status: LedgerPayment['status'] = 'SUCCEEDED',
): LedgerPayment => ({ leaseId: 'lease', amountCents, status, paidAt: day('2026-12-02') });
const returned = (on: string, amountCents = 185_000): LedgerPayment => ({
  ...paid(amountCents, 'REFUNDED'),
  refundedAt: day(on),
});
const december = charge('2026-12-01');

describe('rent that is due soon', () => {
  const soon = (now: string, over: Partial<NoticeLedger> = {}) =>
    rentDueSoon({ terms, charges: [december], payments: [paid(185_000)], ...over }, at(now));

  it('is announced three days before, although the ledger has yet to add it', () => {
    expect(soon('2026-12-28')).toBeNull();
    const january = {
      key: 'rent_due:rent:lease:2027-01',
      due: day('2027-01-01'),
      by: day('2027-01-01'),
      cents: 185_000,
      more: false,
    };
    expect(soon('2026-12-29')).toEqual(january);
    expect(soon('2027-01-01')).toEqual(january);
    expect(soon('2027-01-02')).toBeNull();
    // It is the same email once the ledger has it.
    const charges = [december, charge('2027-01-01')];
    expect(soon('2026-12-30', { charges })).toEqual(january);
  });

  it('follows the day of the lease, its first day and its last', () => {
    const on = (over: Partial<RentSchedule>, now: string) =>
      soon(now, { terms: { ...terms, ...over }, charges: [], payments: [] });
    expect(on({ rentDueDay: 15 }, '2027-01-12')?.due).toEqual(day('2027-01-15'));
    expect(on({ rentDueDay: 15 }, '2026-12-29')).toBeNull();
    expect(on({ startDate: day('2027-01-01') }, '2026-12-29')?.due).toEqual(day('2027-01-01'));
    expect(on({ startDate: day('2027-01-02') }, '2026-12-29')).toBeNull();
    expect(on({ endDate: day('2026-12-31') }, '2026-12-29')).toBeNull();
    expect(on({ status: 'ENDED' }, '2026-12-29')).toBeNull();
  });

  it('is not announced for after the day somebody moves out', () => {
    const leaving = (moveOutDate: string) =>
      soon('2026-12-29', { terms: { ...terms, moveOutDate: day(moveOutDate) } });
    expect(leaving('2026-12-31')).toBeNull();
    expect(leaving('2027-01-01')?.cents).toBe(185_000);
    expect(leaving('2027-01-15')?.cents).toBe(185_000);
  });

  it('asks for what is left of it, and for nothing once it is paid', () => {
    const with_ = (...payments: LedgerPayment[]) =>
      soon('2026-12-29', { payments: [paid(185_000), ...payments] });
    expect(with_(paid(50_000))?.cents).toBe(135_000);
    expect(with_(paid(185_000))).toBeNull();
    // A bank transfer takes days to arrive, and has been made all the same.
    expect(with_(paid(185_000, 'PENDING'))).toBeNull();
    expect(with_(paid(185_000, 'FAILED'))?.cents).toBe(185_000);
  });

  it('says what a late fee comes to, and after which day, where the app adds them', () => {
    const fees = { ...terms, state: 'TX' };
    const january = charge('2027-01-01');
    const fee = (over: Partial<NoticeLedger>) => soon('2026-12-29', { fees, ...over })?.fee;
    expect(fee({})).toEqual({ cents: 7_500, after: day('2027-01-06') });
    // By then they know that a part of it is paid. Virginia counts what is left.
    const payments = [paid(185_000), paid(150_000)];
    expect(fee({ fees: { ...fees, state: 'VA' }, charges: [december, january], payments })).toEqual(
      { cents: 3_500, after: day('2027-01-06') },
    );
    // Connecticut gives nine days.
    expect(fee({ fees: { ...fees, state: 'CT' } })).toEqual({
      cents: 5_000,
      after: day('2027-01-10'),
    });
    expect(fee({ fees: { ...fees, lateFeeCents: 0 } })).toBeUndefined();
    expect(fee({ fees: null })).toBeUndefined();
  });

  it('waits for the day that they can pay it by, and says that one', () => {
    const later = (payBy: string) => ({ ...december, payBy: day(payBy) });
    const of = (now: string, payBy: string, over: Partial<NoticeLedger> = {}) =>
      soon(now, { charges: [later(payBy)], payments: [], ...over });
    const until = {
      ...{ key: 'rent_due:rent:lease:2026-12:2026-12-20', due: day('2026-12-01') },
      ...{ by: day('2026-12-20'), cents: 185_000, more: false },
    };
    for (const now of ['2026-11-30', '2026-12-01', '2026-12-16', '2026-12-21'])
      expect(of(now, '2026-12-20')).toBeNull();
    for (const now of ['2026-12-17', '2026-12-20']) expect(of(now, '2026-12-20')).toEqual(until);
    // Given more time again, it is news again.
    expect(of('2026-12-20', '2026-12-22')?.key).toBe('rent_due:rent:lease:2026-12:2026-12-22');
    expect(of('2026-12-17', '2026-12-20', { payments: [paid(185_000)] })).toBeNull();
    // What else is to be paid by that day comes with it, and nothing that is due sooner.
    const other = (due: string) =>
      charge(due, { kind: 'OTHER', amountCents: 9_900, description: 'Lost key' });
    const with_ = (due: string) =>
      of('2026-12-17', '2026-12-20', { charges: [later('2026-12-20'), other(due)] });
    expect(with_('2026-12-20')).toMatchObject({ cents: 194_900, more: true });
    expect(with_('2026-12-19')).toMatchObject({ cents: 185_000, more: false });
    // Also where the ledger has yet to add it.
    const coming = readComing({ 'rent:lease:2027-01': { amount: '1700.00', payBy: '2027-01-15' } });
    const ahead = { terms: { ...terms, coming } };
    expect(soon('2026-12-30', ahead)).toBeNull();
    expect(soon('2027-01-12', ahead)).toMatchObject({ by: day('2027-01-15'), cents: 170_000 });
  });

  it('is about rent of the lease, not about what somebody called rent', () => {
    const byHand = charge('2026-12-30', { description: 'Garage' });
    expect(soon('2026-12-28', { charges: [december, byHand] })).toBeNull();
  });

  it('leaves older debts to the email about late rent', () => {
    expect(soon('2026-12-29', { payments: [] })).toMatchObject({ cents: 185_000, more: false });
  });

  it('adds what else is due that day, like a deposit', () => {
    const start = { ...terms, startDate: day('2027-01-01') };
    const deposit = charge('2027-01-01', { kind: 'DEPOSIT', description: 'deposit:lease' });
    expect(soon('2026-12-30', { terms: start, charges: [deposit], payments: [] })).toMatchObject({
      cents: 370_000,
      more: true,
    });
    // Without rent there is no email about rent.
    expect(
      soon('2026-12-30', {
        terms: { ...start, rentDueDay: 20 },
        charges: [deposit],
        payments: [],
      }),
    ).toBeNull();
  });
});

describe('rent that turned late', () => {
  const since = at('2026-11-15');
  const late = (now: string, over: Partial<NoticeLedger> = {}, from = since) =>
    rentTurnedLate({ terms, charges: [december], payments: [], ...over }, from, at(now));

  it('is announced from the day after its grace period', () => {
    expect(late('2026-12-06')).toBeNull();
    expect(late('2026-12-07')).toEqual({
      key: 'rent_late:RENT 2026-12-01',
      due: day('2026-12-01'),
      by: day('2026-12-01'),
      cents: 185_000,
      more: false,
      lateFrom: day('2026-12-07'),
    });
  });

  it('is announced from the day after somebody could still pay it', () => {
    const later = { ...december, payBy: day('2026-12-15') };
    expect(late('2026-12-15', { charges: [later] })).toBeNull();
    expect(late('2026-12-16', { charges: [later] })).toEqual({
      key: 'rent_late:RENT 2026-12-01:2026-12-15',
      ...{ due: day('2026-12-01'), by: day('2026-12-15') },
      ...{ cents: 185_000, more: false, lateFrom: day('2026-12-16') },
    });
    // November was given longer than December: that is the one that turned late now.
    const november = { ...charge('2026-11-01'), payBy: day('2026-12-15') };
    expect(late('2026-12-16', { charges: [november, december] })).toMatchObject({
      ...{ due: day('2026-11-01'), cents: 370_000, more: true, lateFrom: day('2026-12-16') },
    });
  });

  it('is news for a week', () => {
    expect(late('2026-12-13')).not.toBeNull();
    expect(late('2026-12-14')).toBeNull();
  });

  it('is not announced when it was paid in time and that payment was returned later', () => {
    const refunded = (on: string, now = '2026-12-10') => late(now, { payments: [returned(on)] });
    expect(refunded('2026-12-07')).toBeNull();
    expect(refunded('2026-12-09')).toBeNull();
    // Given back before it was late, it was as if they had never paid.
    expect(refunded('2026-12-06')?.cents).toBe(185_000);
    // One without a date is from before the app noted it.
    expect(late('2026-12-10', { payments: [paid(185_000, 'REFUNDED')] })).not.toBeNull();
    // Half of it had never been paid.
    expect(late('2026-12-10', { payments: [returned('2026-12-09', 90_000)] })).toMatchObject({
      cents: 185_000,
    });
  });

  it('is not announced for after the day somebody moves out', () => {
    const leaving = (moveOutDate: string) =>
      late('2026-12-07', { terms: { ...terms, moveOutDate: day(moveOutDate) } });
    expect(leaving('2026-11-30')).toBeNull();
    expect(leaving('2026-12-01')).not.toBeNull();
    // What they owe from before is still late.
    expect(
      late(
        '2026-11-08',
        {
          terms: { ...terms, moveOutDate: day('2026-11-30') },
          charges: [charge('2026-11-01'), december],
        },
        at('2026-11-01'),
      ),
    ).toMatchObject({ due: day('2026-11-01'), cents: 185_000 });
  });

  it('is not announced when the money is there or on its way', () => {
    expect(late('2026-12-07', { payments: [paid(185_000)] })).toBeNull();
    expect(late('2026-12-07', { payments: [paid(185_000, 'PENDING')] })).toBeNull();
    expect(late('2026-12-07', { payments: [paid(185_000, 'FAILED')] })).not.toBeNull();
    expect(late('2026-12-07', { payments: [paid(85_000)] })?.cents).toBe(100_000);
  });

  it('says once what is overdue in all, for the latest rent', () => {
    const charges = [
      charge('2026-11-01'),
      charge('2026-12-05', { kind: 'LATE_FEE', amountCents: 7_500, description: 'late-fee' }),
      december,
      // Due, and not late yet.
      charge('2026-12-08', { kind: 'OTHER', amountCents: 9_900, description: 'other' }),
    ];
    expect(late('2026-12-08', { charges })).toMatchObject({
      key: 'rent_late:RENT 2026-12-01',
      cents: 377_500,
      more: true,
    });
    expect(late('2026-12-09', { charges })?.cents).toBe(387_400);
  });

  it('tells the late fee for this rent from other charges', () => {
    const fee = (due: string, month: string) =>
      charge(due, {
        kind: 'LATE_FEE',
        amountCents: 7_500,
        description: `late-fee:lease:${month}`,
      });
    const own = [december, fee('2026-12-07', '2026-12')];
    expect(late('2026-12-07', { charges: own })).toMatchObject({
      cents: 192_500,
      feeCents: 7_500,
      more: false,
    });
    const older = [...own, fee('2026-11-07', '2026-11')];
    expect(late('2026-12-07', { charges: older })).toMatchObject({
      cents: 200_000,
      feeCents: 7_500,
      more: true,
    });
    expect(late('2026-12-07', { charges: [december, older[2]] })).toMatchObject({ more: true });
    expect(late('2026-12-07', { charges: [december, older[2]] })?.feeCents).toBeUndefined();
  });

  it('leaves alone what was late before the emails were turned on', () => {
    expect(late('2026-12-10', {}, at('2026-12-07'))).not.toBeNull();
    expect(late('2026-12-10', {}, at('2026-12-08'))).toBeNull();
  });

  it('leaves alone rent that was entered when it was already late', () => {
    const entered = (createdAt: Date) =>
      late('2026-12-10', { charges: [{ ...december, createdAt }] });
    expect(entered(new Date('2026-12-06T23:59:00Z'))).not.toBeNull();
    expect(entered(day('2026-12-07'))).toBeNull();
  });
});

it('announces the end of a lease for its last thirty days, unless somebody has given notice', () => {
  const lease = {
    startDate: day('2026-01-01'),
    endDate: day('2027-01-31'),
    term: 'FIXED' as const,
    noticeGivenAt: null,
    moveOutDate: null,
  };
  expect(endsSoon(lease, at('2026-12-31'))).toBe(false);
  expect(endsSoon(lease, at('2027-01-01'))).toBe(true);
  expect(endsSoon(lease, at('2027-01-31'))).toBe(true);
  expect(endsSoon(lease, at('2027-02-01'))).toBe(false);
  expect(endsSoon({ ...lease, startDate: day('2027-01-20') }, at('2027-01-10'))).toBe(false);
  expect(endsSoon({ ...lease, noticeGivenAt: day('2026-12-01') }, at('2027-01-10'))).toBe(false);
  expect(endsSoon({ ...lease, moveOutDate: day('2027-01-20') }, at('2027-01-10'))).toBe(false);
});

describe('news of a repair', () => {
  const change = (id: string, fromStatus: string | null, toStatus: string) => ({
    id,
    fromStatus,
    toStatus,
  });
  const told =
    (...ids: string[]) =>
    ({ id }: { id: string }) =>
      ids.includes(id);
  const scheduled = change('1', 'NEW', 'ASSIGNED');
  const done = change('2', 'ASSIGNED', 'DONE');

  it('is its latest change, once', () => {
    expect(repairNews([], told())).toBeNull();
    expect(repairNews([scheduled], told())).toBe(scheduled);
    expect(repairNews([scheduled, done], told())).toBe(done);
    expect(repairNews([scheduled, done], told('1'))).toBe(done);
    expect(repairNews([scheduled, done], told('1', '2'))).toBeNull();
  });

  it('is nothing when a slip was put right before anybody was told', () => {
    const back = change('3', 'DONE', 'ASSIGNED');
    expect(repairNews([scheduled, done, back], told('1'))).toBeNull();
    // Somebody who was told that it is done has to hear that it is not.
    expect(repairNews([scheduled, done, back], told('1', '2'))).toBe(back);
    expect(repairNews([scheduled, change('2', 'ASSIGNED', 'NEW')], told())).toBeNull();
    // What it was when the emails were turned on is what they know.
    expect(repairNews([done, back], told())).toBeNull();
  });
});

describe('who gets them', () => {
  const tenant = (name: string, email: string | null, over: Partial<NoticeTenant> = {}) => ({
    name,
    email,
    emailRemindersEnabled: true,
    ...over,
  });
  const user = (email: string, over = {}) => ({
    email,
    emailNotificationsEnabled: true,
    passwordHash: 'scrypt$hash',
    ...over,
  });

  it('is everybody with an address, and only who can sign in gets a button', () => {
    expect(
      noticeRecipients([
        tenant('Alex', ' Alex@Example.test ', { user: user('alex@example.test') }),
        tenant('Sam', 'sam@example.test'),
        tenant('Ana', null, { user: user('ana@example.test', { passwordHash: null }) }),
        tenant('Nobody', null),
        tenant('Typo', 'typo@example'),
      ]),
    ).toEqual([
      { name: 'Alex', email: 'alex@example.test', login: true },
      { name: 'Sam', email: 'sam@example.test', login: false },
      { name: 'Ana', email: 'ana@example.test', login: false },
    ]);
  });

  it('is one of two who share an address: the one who can sign in with it', () => {
    const alex = tenant('Alex', 'home@example.test');
    const sam = tenant('Sam', 'home@example.test', { user: user('home@example.test') });
    const one = [{ name: 'Sam', email: 'home@example.test', login: true }];
    expect(noticeRecipients([alex, sam])).toEqual(one);
    expect(noticeRecipients([sam, alex])).toEqual(one);
  });

  it('is nobody who turned them off, also at an address they share', () => {
    const off = user('home@example.test', { emailNotificationsEnabled: false });
    expect(
      noticeRecipients([
        tenant('Alex', 'home@example.test'),
        tenant('Sam', 'HOME@example.test', { user: off }),
        tenant('Ana', 'ana@example.test'),
      ]).map(({ name }) => name),
    ).toEqual(['Ana']);
  });

  it('is nobody without payment reminders when it is about rent', () => {
    const off = { emailRemindersEnabled: false };
    const people = [
      tenant('Alex', 'alex@example.test', { user: user('alex@example.test'), ...off }),
      tenant('Sam', 'sam@example.test', off),
      tenant('Ana', 'ana@example.test'),
    ];
    const names = (options?: { rent: boolean }) =>
      noticeRecipients(people, options).map(({ name }) => name);
    expect(names({ rent: true })).toEqual(['Ana']);
    expect(names()).toEqual(['Alex', 'Sam', 'Ana']);
  });
});
