import { describe, expect, it } from 'vitest';
import {
  chargeData,
  dueBy,
  graceEnd,
  isByHand,
  isOverdue,
  isPastGrace,
  isReservedDescription,
  missingRent,
  planRentCharges,
  readComing,
  rentDueIn,
  stampOf,
  type LedgerCharge,
  type RentSchedule,
} from '@/lib/ledger/core';
import { keptComing } from '@/lib/ledger/coming';
import { buildLeaseStatement, scheduledRent, statementStatus } from '@/lib/ledger/statement';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const day = (date: Date) => date.toISOString().slice(0, 10);
const RENT = 185_000;
const january = 'rent:L1:2027-01';

const lease = (coming: Parameters<typeof keptComing>[0] = null): RentSchedule => ({
  ...{ id: 'L1', status: 'ACTIVE', startDate: d('2026-03-01'), endDate: d('2027-02-28') },
  ...{ monthlyRentCents: RENT, lateFeeCents: 7_500, graceDays: 5, rentDueDay: 1 },
  ...{ steps: null, extras: [], term: 'FIXED', nextStart: null, coming: readComing(coming) },
});

describe('more time to pay', () => {
  const due = d('2026-12-01');
  const rent = (payBy?: string) => ({ dueDate: due, payBy: payBy ? d(payBy) : null });

  it('asks for it by then, and never sooner than it is due', () => {
    expect(day(dueBy(rent()))).toBe('2026-12-01');
    expect(day(dueBy(rent('2026-12-15')))).toBe('2026-12-15');
    expect(day(dueBy(rent('2026-11-15')))).toBe('2026-12-01');
  });

  it('comes on top of the days of grace only where it is longer', () => {
    expect(day(graceEnd(rent(), 5))).toBe('2026-12-06');
    expect(day(graceEnd(rent('2026-12-04'), 5))).toBe('2026-12-06');
    expect(day(graceEnd(rent('2026-12-15'), 5))).toBe('2026-12-15');
    expect(isPastGrace(rent('2026-12-15'), 5, d('2026-12-15'))).toBe(false);
    expect(isPastGrace(rent('2026-12-15'), 5, d('2026-12-16'))).toBe(true);
  });

  it('keeps everything from being late, a late fee too', () => {
    const at = (kind: LedgerCharge['kind'], payBy: string | undefined, on: string) =>
      isOverdue({ kind, ...rent(payBy) }, 5, d(on));
    expect([at('RENT', undefined, '2026-12-06'), at('RENT', undefined, '2026-12-07')]).toEqual([
      false,
      true,
    ]);
    expect([at('OTHER', undefined, '2026-12-01'), at('OTHER', undefined, '2026-12-02')]).toEqual([
      false,
      true,
    ]);
    // A late fee is overdue at once.
    expect(at('LATE_FEE', undefined, '2026-12-01')).toBe(true);
    for (const kind of ['RENT', 'OTHER', 'LATE_FEE', 'DEPOSIT'] as const)
      expect([at(kind, '2026-12-20', '2026-12-20'), at(kind, '2026-12-20', '2026-12-21')]).toEqual([
        false,
        true,
      ]);
  });

  it('is said on the ledger, where it is due and not late', () => {
    const status = (payBy: string | undefined, on: string) =>
      statementStatus({
        ...rent(payBy),
        ...{ amountCents: RENT, paidCents: 0, graceDays: 5, asOf: d(on) },
      });
    expect(status(undefined, '2026-12-10')).toBe('LATE');
    expect(status('2026-12-15', '2026-12-10')).toBe('DUE');
    expect(status('2026-12-15', '2026-12-16')).toBe('LATE');
    expect(status('2026-12-15', '2026-11-30')).toBe('SCHEDULED');
  });
});

describe('rent to come that was changed ahead', () => {
  const lowered = { [january]: { amount: '1700.00', payBy: null } };

  it('is charged that way once it is due, and says what the lease asks for', () => {
    const [charge] = missingRent(lease(lowered), [], '2027-01', '2027-01');
    expect(charge).toEqual({
      ...{ leaseId: 'L1', kind: 'RENT', amountCents: 170_000, originalCents: RENT },
      ...{ dueDate: d('2027-01-01'), description: january },
    });
    expect(chargeData('org', charge)).toMatchObject({
      amount: '1700.00',
      originalAmount: '1850.00',
    });
    const planned = planRentCharges(lease(lowered), [], [], d('2027-01-10'));
    expect(planned).toEqual([charge]);
  });

  it('is only about that month', () => {
    const plan = missingRent(lease(lowered), [], '2026-12', '2027-02');
    expect(plan.map(({ amountCents }) => amountCents)).toEqual([RENT, 170_000, RENT]);
    expect(plan[0]).not.toHaveProperty('originalCents');
    expect(chargeData('org', plan[0])).toMatchObject({ originalAmount: null, payBy: undefined });
  });

  it('can be nothing, which is still a charge, so that it isn’t asked for', () => {
    const waived = lease({ [january]: { amount: '0.00', payBy: null } });
    expect(missingRent(waived, [], '2027-01', '2027-01')).toMatchObject([
      { amountCents: 0, originalCents: RENT },
    ]);
    const { rows } = buildLeaseStatement({
      ...{ lease: waived, charges: [], payments: [], asOf: d('2026-12-22') },
    });
    expect(rows.find(({ key }) => key === january)).toMatchObject({
      ...{ status: 'WAIVED', amountCents: 0, originalCents: RENT, derived: true },
    });
  });

  it('can have more time', () => {
    const later = lease({ [january]: { amount: null, payBy: '2027-01-15' } });
    const [charge] = missingRent(later, [], '2027-01', '2027-01');
    expect(charge).toMatchObject({ amountCents: RENT, payBy: d('2027-01-15') });
    expect(charge).not.toHaveProperty('originalCents');
    expect(chargeData('org', charge)).toMatchObject({
      originalAmount: null,
      payBy: d('2027-01-15'),
    });
  });

  it('counts as what is due in its month, until its charge says so itself', () => {
    expect(rentDueIn(lease(), '2027-01')).toBe(RENT);
    expect(rentDueIn(lease(lowered), '2027-01')).toBe(170_000);
    expect(rentDueIn(lease(lowered), '2027-02')).toBe(RENT);
    expect(rentDueIn(lease(lowered), '2027-01', new Map([[january, 160_000]]))).toBe(160_000);
    expect(rentDueIn(lease({ [january]: { amount: null, payBy: '2027-01-15' } }), '2027-01')).toBe(
      RENT,
    );
  });

  it('can be changed on the ledger by the key of its charge', () => {
    const terms = lease({ [january]: { amount: '1700.00', payBy: '2027-01-15' } });
    const asOf = d('2026-12-22');
    const { rows } = buildLeaseStatement({ lease: terms, charges: [], payments: [], asOf });
    const row = rows.find(({ key }) => key === january)!;
    expect(row).toMatchObject({
      ...{ chargeId: january, derived: true, byHand: false, name: null },
      ...{ amountCents: 170_000, originalCents: RENT, payBy: d('2027-01-15') },
    });
    // The charge that it becomes is the same to whoever looks at it.
    const [charge] = scheduledRent(terms, [], asOf);
    expect(row.stamp).toBe(stampOf(charge));
    const posted: LedgerCharge = { ...charge, id: 'c1' };
    expect(stampOf(posted)).toBe(row.stamp);
  });

  it('is kept as short as it can be', () => {
    const none = { cents: null, payBy: null };
    const kept = keptComing(null, january, { cents: 170_000, payBy: null });
    expect(kept).toEqual(lowered);
    const two = keptComing(kept, 'rent:L1:2027-02', { cents: null, payBy: d('2027-02-10') });
    expect(two).toEqual({ ...lowered, 'rent:L1:2027-02': { amount: null, payBy: '2027-02-10' } });
    expect(keptComing(two, january, { cents: 0, payBy: null })).toMatchObject({
      [january]: { amount: '0.00', payBy: null },
    });
    // As the lease says again, there is nothing to keep.
    expect(keptComing(two, january, none)).toEqual({
      'rent:L1:2027-02': { amount: null, payBy: '2027-02-10' },
    });
    expect(keptComing(kept, january, none)).toBeNull();
    expect(keptComing(null, january, none)).toBeNull();
    expect(readComing(kept)?.get(january)).toEqual({ cents: 170_000, payBy: null });
    expect(readComing(null)).toBeNull();
  });
});

describe('what a manager saw of a charge', () => {
  const charge = {
    ...{ kind: 'OTHER' as const, amountCents: 15_000, description: 'Pet fee' },
    ...{ dueDate: d('2026-12-01'), payBy: null },
  };

  it('is another once anything of it that they see has changed', () => {
    const others = [
      { kind: 'RENT' as const },
      { amountCents: 15_001 },
      { description: 'Pet rent' },
      { description: null },
      { dueDate: d('2026-12-02') },
      { payBy: d('2026-12-15') },
    ].map((change) => stampOf({ ...charge, ...change }));
    expect(new Set([stampOf(charge), ...others]).size).toBe(7);
    // No name is a name like any other: it never passes for the end of another part.
    expect(stampOf({ ...charge, description: 'null]' })).not.toBe(
      stampOf({ ...charge, description: null }),
    );
  });

  it('is by hand unless its name is one of the lease’s keys', () => {
    for (const description of ['Pet fee', 'Pet rent: extra', '', null, undefined])
      expect(isByHand({ description })).toBe(true);
    for (const key of [
      january,
      'prorated:L1:2026-03-15',
      'late-fee:L1:2026-12',
      'setup:deposit:L1',
    ])
      expect([isByHand({ description: key }), isReservedDescription(` ${key} `)]).toEqual([
        false,
        true,
      ]);
  });
});
