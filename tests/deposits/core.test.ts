import { describe, expect, it } from 'vitest';
import {
  accountOf,
  ADDRESS_LENGTH,
  NOTE_LENGTH,
  parseAddress,
  parseDeduction,
  parseDue,
  parseNote,
  parsePaid,
  parseSending,
  partOf,
  settlementOf,
  WHAT_LENGTH,
  type Extra,
  type StayLedger,
} from '@/lib/deposits/core';
import {
  computeBalance,
  keptRef,
  owedCharges,
  settledRef,
  type ChargeKindName,
  type LedgerCharge,
  type LedgerPayment,
} from '@/lib/ledger/core';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const NOW = d('2027-01-04');

const charge = (
  day: string,
  dollars: number,
  kind: ChargeKindName = 'RENT',
  description = kind === 'RENT' ? `rent:one:${day.slice(0, 7)}` : null,
): LedgerCharge => ({
  id: `charge ${day} ${kind} ${description ?? ''}`,
  leaseId: 'one',
  kind,
  amountCents: dollars * 100,
  dueDate: d(day),
  description,
});
const payment = (
  id: string,
  day: string,
  dollars: number,
  over: Partial<LedgerPayment> = {},
): LedgerPayment => ({
  ...{ id, leaseId: 'one', amountCents: dollars * 100, status: 'SUCCEEDED', paidAt: d(day) },
  ...over,
});
const DEPOSIT = charge('2026-01-01', 1850, 'DEPOSIT', 'setup:deposit:one');
/** A year that ended on December 31, with three months of it on the ledger. */
const lease = (over: Partial<StayLedger> = {}): StayLedger => ({
  id: 'one',
  status: 'ENDED',
  startDate: d('2026-01-01'),
  endDate: d('2026-12-31'),
  moveOutDate: d('2026-12-31'),
  term: 'FIXED',
  rentDueDay: 1,
  steps: null,
  prorateLastMonth: true,
  charges: [DEPOSIT, charge('2026-01-01', 1850), charge('2026-11-01', 1850)],
  payments: [payment('move-in', '2026-01-01', 3700), payment('november', '2026-11-01', 1850)],
  ...over,
});
const extra = (over: Partial<Extra> = {}): Extra => ({
  heldCents: 0,
  interestCents: 0,
  deductions: [],
  ...over,
});
const off = (...dollars: number[]) => dollars.map((one) => ({ cents: one * 100 }));
const account = (stay: StayLedger[], over: Partial<Extra> = {}) =>
  accountOf(stay, extra(over), NOW);
const lines = (all: { name: string; cents: number }[]) =>
  all.map(({ name, cents }) => `${name} ${cents / 100}`);

/** The ledger after the statement, by what the plan for it says. */
function settled(stay: StayLedger[], over: Partial<Extra> = {}) {
  const with_ = extra(over);
  const { whole, parts, kept } = settlementOf(stay, with_, NOW);
  const marked = { depositReturnId: 'back' };
  return stay.map((one, index) => {
    const charges = one.charges.map((it) => (it.kind === 'DEPOSIT' ? { ...it, ...marked } : it));
    if (index === stay.length - 1)
      with_.deductions.forEach(({ cents }, at) =>
        charges.push({
          ...charge('2027-01-04', cents / 100, 'OTHER', `Repair ${at}`),
          ...marked,
        }),
      );
    const payments = one.payments.flatMap((it): LedgerPayment[] => {
      const back = { ...it, ...marked, status: 'REFUNDED' as const, refundedAt: NOW };
      if (whole.includes(it.id!)) return [back];
      const part = parts.find(({ paymentId }) => paymentId === it.id);
      if (!part) return [it];
      return [
        { ...it, amountCents: it.amountCents - part.cents },
        {
          ...back,
          id: `part of ${it.id}`,
          amountCents: part.cents,
          providerReference: settledRef(it.id!, 'back'),
        },
      ];
    });
    for (const { leaseId, cents } of kept)
      if (leaseId === one.id)
        payments.push({
          ...payment(`kept ${leaseId}`, '2027-01-04', cents / 100, marked),
          providerReference: keptRef('back', leaseId),
        });
    return { ...one, charges, payments };
  });
}
/** What is owed and what is too much on each lease; and what the landlord has kept of all of it. */
function ledger(stay: StayLedger[]) {
  const balances = stay.map((one) =>
    computeBalance(owedCharges(one, one.charges, one.payments), one.payments),
  );
  return {
    owed: balances.map(({ outstandingCents }) => outstandingCents / 100),
    ahead: balances.map(({ creditCents }) => creditCents / 100),
    earned:
      stay
        .flatMap(({ payments }) => payments)
        .reduce((all, p) => (p.status === 'SUCCEEDED' ? all + p.amountCents : all), 0) / 100,
  };
}

describe('how a deposit stands once its tenants have left', () => {
  it('goes back whole where nothing is owed', () => {
    const all = account([lease()]);
    expect(lines(all.held)).toEqual(['Security deposit 1850']);
    expect(all.unpaid).toEqual([]);
    expect([all.back, all.short, all.kept, all.coming]).toEqual([185_000, 0, 0, 0]);
    expect(settlementOf([lease()], extra(), NOW)).toEqual({
      whole: [],
      parts: [{ paymentId: 'move-in', cents: 185_000 }],
      kept: [],
    });
    expect(ledger(settled([lease()]))).toEqual({ owed: [0], ahead: [0], earned: 3700 });
  });

  it('pays unpaid rent, fees and deductions first', () => {
    const stay = [
      lease({
        charges: [
          ...lease().charges,
          charge('2026-12-01', 1850),
          charge('2026-12-07', 75, 'LATE_FEE', 'late-fee:one:2026-12'),
        ],
        payments: [...lease().payments, payment('december', '2026-12-20', 1000)],
      }),
    ];
    const all = account(stay, { deductions: off(240, 85.5) });
    expect(lines(all.unpaid)).toEqual(['December rent 850', 'December late fee 75']);
    expect(all.unpaid.map(({ due }) => due)).toEqual(['2026-12-01', '2026-12-07']);
    expect([all.owing, all.back, all.short, all.kept]).toEqual([125_050, 59_950, 0, 125_050]);
    const after = settled(stay, { deductions: off(240, 85.5) });
    // What is kept is earned; what went back isn't.
    expect(ledger(after)).toEqual({ owed: [0], ahead: [0], earned: 6550 - 1850 + 1250.5 });
    expect(account(after)).toMatchObject({ held: [], unpaid: [], inHand: 0 });
  });

  it('is kept as a whole where more is owed, and the rest stays owed', () => {
    const all = account([lease()], { deductions: off(2000) });
    expect([all.back, all.short, all.kept]).toEqual([0, 15_000, 185_000]);
    expect(ledger(settled([lease()], { deductions: off(2000) }))).toEqual({
      ...{ owed: [150], ahead: [0], earned: 3700 + 1850 },
    });
  });

  it('counts what they paid ahead, and a payment that was held as a whole', () => {
    const stay = [lease({ payments: [...lease().payments, payment('twice', '2026-11-02', 1850)] })];
    expect(lines(account(stay).held)).toEqual(['Security deposit 1850', 'Paid ahead 1850']);
    const plan = settlementOf(stay, extra(), NOW);
    expect(plan.whole).toEqual(['twice']);
    expect(plan.parts).toEqual([{ paymentId: 'move-in', cents: 185_000 }]);
    expect(ledger(settled(stay))).toEqual({ owed: [0], ahead: [0], earned: 3700 });
  });

  it('names each deposit, and says what was asked for where less came in', () => {
    const pet = charge('2026-01-01', 300, 'DEPOSIT', 'setup:pet-deposit:one');
    const stay = [
      lease({
        charges: [...lease().charges, pet],
        payments: [payment('move-in', '2026-01-01', 3800), payment('later', '2026-11-01', 1850)],
      }),
    ];
    expect(account(stay).held).toEqual([
      { name: 'Security deposit', cents: 185_000 },
      { name: 'Pet deposit', cents: 10_000, of: 30_000 },
    ]);
    // Nobody owes the rest of it any more.
    expect(account(stay)).toMatchObject({ unpaid: [], back: 195_000 });
    expect(ledger(settled(stay)).owed).toEqual([0]);
  });

  it('shows a deposit that never came in', () => {
    const all = account([lease({ payments: [payment('rent', '2026-01-01', 1850)] })]);
    expect(all.held).toEqual([{ name: 'Security deposit', cents: 0, of: 185_000 }]);
    expect(lines(all.unpaid)).toEqual(['November rent 1850']);
    expect([all.back, all.short, all.typed]).toEqual([0, 185_000, false]);
  });

  it('takes what somebody says is held, where the ledger knows of no deposit', () => {
    const stay = [
      lease({
        charges: [charge('2026-11-01', 1850), charge('2026-12-01', 1850)],
        payments: [payment('november', '2026-11-01', 1850)],
      }),
    ];
    const all = account(stay, { heldCents: 200_000, interestCents: 1_250 });
    expect(all.typed).toBe(true);
    expect(lines(all.held)).toEqual(['Security deposit 2000', 'Interest 12.5']);
    expect([all.back, all.kept]).toEqual([16_250, 185_000]);
    // The deposit itself was never on the ledger. What is kept of it pays the rent.
    expect(settlementOf(stay, extra({ heldCents: 200_000 }), NOW)).toEqual({
      ...{ whole: [], parts: [], kept: [{ leaseId: 'one', cents: 185_000 }] },
    });
    expect(ledger(settled(stay, { heldCents: 200_000 }))).toMatchObject({ owed: [0], ahead: [0] });
  });

  it('says what went back before', () => {
    const stay = [
      lease({
        payments: [
          payment('move-in', '2026-01-01', 3200),
          payment('back', '2026-01-01', 500, { status: 'REFUNDED', refundedAt: d('2027-01-02') }),
          payment('november', '2026-11-01', 1850),
        ],
      }),
    ];
    const all = account(stay, { deductions: off(100) });
    expect(lines(all.held)).toEqual(['Security deposit 1850', 'Given back before -500']);
    expect([all.inHand, all.back]).toEqual([135_000, 125_000]);
    expect(ledger(settled(stay, { deductions: off(100) }))).toEqual({
      ...{ owed: [0], ahead: [0], earned: 3700 + 100 },
    });
  });

  it('waits for money that is on its way', () => {
    const coming = payment('bank', '2027-01-03', 925, { status: 'PENDING', paidAt: null });
    expect(account([lease({ payments: [...lease().payments, coming] })]).coming).toBe(92_500);
  });

  it('counts only what is due by now while they still live there', () => {
    const stay = [
      lease({
        status: 'ACTIVE',
        endDate: d('2027-01-31'),
        moveOutDate: d('2027-01-31'),
        charges: [
          ...lease().charges,
          charge('2027-01-01', 1850),
          charge('2027-01-20', 60, 'OTHER', 'New key'),
        ],
      }),
    ];
    expect(lines(account(stay).unpaid)).toEqual(['January rent 1850']);
  });

  it('is nothing for a lease that was called off', () => {
    const called = lease({ status: 'TERMINATED', moveOutDate: d('2026-01-01') });
    expect(account([called]).unpaid).toEqual([]);
  });
});

describe('a stay of several leases', () => {
  const [first, second] = [
    lease({
      startDate: d('2025-01-01'),
      endDate: d('2025-12-31'),
      moveOutDate: null,
      charges: [
        charge('2025-01-01', 1500, 'DEPOSIT', 'setup:deposit:one'),
        charge('2025-12-01', 1800),
      ],
      payments: [payment('deposit', '2025-01-01', 1500), payment('late', '2025-12-05', 1700)],
    }),
    lease({
      id: 'two',
      charges: [
        { ...charge('2026-01-01', 350, 'DEPOSIT', 'setup:deposit:two'), leaseId: 'two' },
        { ...charge('2026-12-01', 1850, 'RENT', 'rent:two:2026-12'), leaseId: 'two' },
      ],
      payments: [payment('more', '2026-01-01', 350, { leaseId: 'two' })],
    }),
  ];

  it('has one deposit, and pays what is unpaid on any of them', () => {
    const all = account([first, second], { deductions: off(50) });
    expect(all.held).toEqual([{ name: 'Security deposit', cents: 185_000 }]);
    expect(lines(all.unpaid)).toEqual(['December rent 100', 'December rent 1850']);
    expect([all.back, all.short]).toEqual([0, 15_000]);
    // The oldest debt is paid first; what is left is owed on the last lease.
    expect(settlementOf([first, second], extra({ deductions: off(50) }), NOW)).toEqual({
      whole: ['deposit', 'more'],
      parts: [],
      kept: [
        { leaseId: 'one', cents: 10_000 },
        { leaseId: 'two', cents: 175_000 },
      ],
    });
    expect(ledger(settled([first, second], { deductions: off(50) }))).toEqual({
      ...{ owed: [0, 150], ahead: [0, 0], earned: 1700 + 1850 },
    });
  });
});

describe('the leases of a stay whose deposit is settled together', () => {
  const stay = ['a', 'b', 'c', 'd'].map((id) => ({ id }));
  const part = (leaseId: string, ...sent: string[]) =>
    partOf(stay, new Set(sent), leaseId)
      .map(({ id }) => id)
      .join('');

  it('are all of them until a statement is sent', () => {
    for (const { id } of stay) expect(part(id)).toBe('abcd');
    expect(part('unknown')).toBe('');
  });

  it('end with the lease it was sent for, and what follows begins anew', () => {
    expect(['a', 'b', 'c', 'd'].map((id) => part(id, 'b'))).toEqual(['ab', 'ab', 'cd', 'cd']);
    expect(['a', 'b', 'c', 'd'].map((id) => part(id, 'a', 'd'))).toEqual([
      ...['a', 'bcd', 'bcd', 'bcd'],
    ]);
  });
});

describe('what somebody types for a statement', () => {
  const form = (values: Record<string, string>) => new Map(Object.entries(values));

  it('is a deduction with its amount, and its room if there is one', () => {
    const typed = { what: '  Broken \n blind ', amount: '$1,045.50', room: 'kitchen' };
    expect(parseDeduction(form(typed))).toEqual({
      ok: true,
      data: { what: 'Broken blind', cents: 104_550, roomId: 'kitchen' },
    });
    expect(parseDeduction(form({ ...typed, room: '' }))).toMatchObject({ data: { roomId: null } });
  });

  it('is asked for again where something is missing', () => {
    const problems = (what: string, amount: string) => {
      const parsed = parseDeduction(form({ what, amount }));
      return parsed.ok ? null : parsed.problems;
    };
    const amount = 'Enter an amount, like 180.00.';
    expect(problems('', '')).toEqual({ what: 'Say what it is for.', amount });
    for (const wrong of ['0', '-5', 'ten', '1.234'])
      expect(problems('Key', wrong)).toEqual({ amount });
    expect(problems('x'.repeat(WHAT_LENGTH), '5')).toBeNull();
    expect(problems('x'.repeat(WHAT_LENGTH + 1), '5')).toEqual({
      what: 'Use up to 120 characters.',
    });
    // The ledger would take it for the rent of a month.
    expect(problems('rent:one:2026-12', '5')).toEqual({ what: 'Use other words.' });
  });

  it('is an address on one line or on several', () => {
    expect(parseAddress(' 14  Elm St \r\n\n Dallas, TX 75201 ')).toBe(
      '14 Elm St\nDallas, TX 75201',
    );
    expect(parseAddress('  ')).toBeNull();
    expect(parseAddress(null)).toBeNull();
    expect(parseAddress('x'.repeat(ADDRESS_LENGTH))).toHaveLength(ADDRESS_LENGTH);
    expect(() => parseAddress('x'.repeat(ADDRESS_LENGTH + 1))).toThrow('Use up to 300 characters.');
  });

  it('is a note with its lines', () => {
    expect(parseNote(' Two checks:\n\n 1042 for Alex, \n1043  for Sam ')).toBe(
      'Two checks:\n1042 for Alex,\n1043 for Sam',
    );
    expect(parseNote(' \n ')).toBeNull();
    expect(parseNote('x'.repeat(NOTE_LENGTH))).toHaveLength(NOTE_LENGTH);
    expect(() => parseNote('x'.repeat(NOTE_LENGTH + 1))).toThrow('Use up to 1000 characters.');
  });

  it('is the day by when it has to be back, or none', () => {
    expect(parseDue(' 2027-02-15 ')).toEqual(d('2027-02-15'));
    for (const none of ['', '  ', null, undefined]) expect(parseDue(none)).toBeNull();
    for (const wrong of ['2027-02-30', '15 Feb', '2027-2-15'])
      expect(() => parseDue(wrong)).toThrow('Enter a valid date.');
  });

  it('is how the money goes back, and when', () => {
    const now = new Date('2027-01-04T22:00:00Z');
    const read = (values: Record<string, string>) => parsePaid(form(values), now);
    const typed = { paidWith: 'CHECK', checkNumber: ' 1042 ', date: '2027-01-04' };
    expect(read(typed)).toEqual({
      ok: true,
      data: { with: 'CHECK', checkNumber: '1042', on: '2027-01-04' },
    });
    // Only a check has a number.
    expect(read({ ...typed, paidWith: 'ZELLE' })).toMatchObject({ data: { checkNumber: null } });
    // It is the next day already further east.
    expect(read({ ...typed, date: '2027-01-05' }).ok).toBe(true);
    expect(read({ ...typed, date: '2027-01-06' })).toEqual({
      ok: false,
      problems: { date: 'This date is in the future.' },
    });
    expect(read({ checkNumber: '1'.repeat(41) })).toEqual({
      ok: false,
      problems: { paidWith: 'Choose how you pay it.', date: 'Enter the date you pay it.' },
    });
    expect(read({ ...typed, checkNumber: '1'.repeat(41) })).toEqual({
      ok: false,
      problems: { checkNumber: 'Use up to 40 characters.' },
    });
    expect(read({ ...typed, paidWith: 'toString' }).ok).toBe(false);
  });

  it('is who gets it by email, or else the day it went out', () => {
    const now = new Date('2027-01-04T22:00:00Z');
    const read = (values: Record<string, string>) => parseSending(form(values), now);
    const cash = { paidWith: 'CASH', date: '2027-01-04' };
    const paid = { with: 'CASH', checkNumber: null, on: '2027-01-04' };
    const ok = (data: object) => ({ ok: true, data });
    expect(read({ email: 'on', ...cash })).toEqual(ok({ email: true, paid, sentOn: null }));
    // Nothing goes back, and it went out on paper today.
    expect(read({})).toEqual(ok({ email: false, paid: null, sentOn: null }));
    expect(read({ sentOn: '2026-12-20', ...cash })).toEqual(
      ok({ email: false, paid, sentOn: '2026-12-20' }),
    );
    // An email goes out now, whatever else is said.
    expect(read({ email: 'on', sentOn: '2026-12-20' })).toEqual(
      ok({ email: true, paid: null, sentOn: null }),
    );
    expect(read({ sentOn: '2027-01-05' }).ok).toBe(true);
    expect(read({ sentOn: '2027-01-06' })).toEqual({
      ok: false,
      problems: { sentOn: 'This date is in the future.' },
    });
    // All that is missing is said at once.
    expect(read({ sentOn: '', date: '' })).toEqual({
      ok: false,
      problems: {
        sentOn: 'Enter the date you sent it.',
        paidWith: 'Choose how you pay it.',
        date: 'Enter the date you pay it.',
      },
    });
    expect(read({ sentOn: '2026-12-20', date: '2027-01-04' })).toEqual({
      ok: false,
      problems: { paidWith: 'Choose how you pay it.' },
    });
  });
});

it('adds up, whatever was charged and paid', () => {
  // A small generator of its own, so that a failure can be repeated.
  let seed = 7;
  const next = (upTo: number) => {
    seed = (seed * 16_807) % 2_147_483_647;
    return seed % upTo;
  };
  const kinds: ChargeKindName[] = ['RENT', 'RENT', 'LATE_FEE', 'OTHER', 'DEPOSIT'];
  for (let round = 0; round < 400; round++) {
    const stay = Array.from({ length: 1 + next(3) }, (_, at): StayLedger => {
      const id = `lease ${at}`;
      const year = 2023 + at;
      const month = () => String(1 + next(12)).padStart(2, '0');
      return lease({
        id,
        startDate: d(`${year}-01-01`),
        endDate: d(`${year}-12-31`),
        moveOutDate: at === 2 ? d(`${year}-12-20`) : null,
        charges: Array.from({ length: 1 + next(6) }, (__, no) => {
          const kind = kinds[next(kinds.length)];
          const day = `${year}-${month()}-01`;
          const key = kind === 'RENT' ? `rent:${id}:${day.slice(0, 7)}` : `${kind} ${no}`;
          return { ...charge(day, next(2000), kind, key), id: `${id} charge ${no}`, leaseId: id };
        }),
        payments: Array.from({ length: next(6) }, (__, no) =>
          payment(`${id} payment ${no}`, `${year}-${month()}-1${next(10)}`, 1 + next(2500), {
            leaseId: id,
            status: (['SUCCEEDED', 'SUCCEEDED', 'SUCCEEDED', 'REFUNDED', 'FAILED'] as const)[
              next(5)
            ],
            refundedAt: d(`${year}-${month()}-20`),
          }),
        ),
      });
    });
    const over = { deductions: off(...Array.from({ length: next(3) }, () => 1 + next(900))) };
    const [before, all] = [ledger(stay), account(stay, over)];
    expect(all.back - all.short).toBe(all.inHand - all.owing);
    expect(all.kept + all.back).toBe(all.inHand);
    const after = settled(stay, over);
    const { owed, ahead, earned } = ledger(after);
    expect(ahead, `round ${round}`).toEqual(stay.map(() => 0));
    expect(Math.round(owed.reduce((sum, one) => sum + one, 0) * 100)).toBe(all.short);
    // Nothing got lost: what was there is kept or went back.
    if (!all.typed) expect(Math.round((before.earned - earned) * 100)).toBe(all.back);
    // A second statement has nothing left to say.
    expect(account(after)).toMatchObject({ inHand: 0, back: 0, owing: all.short });
  }
});
