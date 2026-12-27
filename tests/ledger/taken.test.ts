import type { Charge } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { lateFeeKey, rentKey } from '@/lib/ledger/core';
import {
  chargeOf,
  rentRow,
  takenOff,
  withTaken,
  type RentRow,
  type TakenRent,
} from '@/lib/ledger/taken';
import { d } from '../db/landlord';

const LEASE = 'lease-1';
const lease = {
  id: LEASE,
  startDate: d('2026-09-01'),
  rentDueDay: 1,
  steps: null,
  prorateFirstMonth: true,
  chargedFrom: null,
  graceDays: 5,
  state: null,
};
const row = (change: Partial<RentRow> & Pick<RentRow, 'description' | 'dueDate'>): RentRow => ({
  id: change.description,
  kind: 'RENT',
  amount: '1500.00',
  originalAmount: null,
  coversThrough: null,
  automatic: false,
  createdAt: '2026-12-01T06:00:00.000Z',
  ...change,
});
const rent = (month: string, change: Partial<RentRow> = {}) =>
  row({ description: rentKey(LEASE, month), dueDate: `${month}-01`, ...change });
const fee = (month: string, change: Partial<RentRow> = {}) =>
  row({
    ...{ description: lateFeeKey(LEASE, month), dueDate: `${month}-06` },
    ...{ kind: 'LATE_FEE', amount: '75.00', automatic: true },
    ...change,
  });
const [october, november, december] = ['2026-10', '2026-11', '2026-12'].map((month) => rent(month));
const cut = (was: RentRow, amount: string, coversThrough: string) => ({
  ...was,
  ...{ amount, coversThrough },
});

/** The day a lease was ended, and a later one on which that is undone. */
const ENDED = new Date('2026-12-02T15:00:00.000Z');
const UNDONE = new Date('2026-12-04T15:00:00.000Z');
const off = (was: RentRow, left: TakenRent['left'] = null, at = ENDED): TakenRent => ({
  ...{ was, left },
  at: at.toISOString(),
});
const again = (taken: TakenRent[], rows: RentRow[], now = UNDONE, change = {}) =>
  withTaken({ ...lease, ...change }, taken, rows, now).toSorted((a, b) =>
    a.dueDate.localeCompare(b.dueDate),
  );

describe('the rent a lease keeps', () => {
  const charge = {
    ...{ id: 'charge-1', organizationId: 'org', leaseId: LEASE, kind: 'RENT' },
    ...{ amount: '1500', originalAmount: null, dueDate: d('2026-12-01'), coversThrough: null },
    ...{ description: rentKey(LEASE, '2026-12'), automatic: false },
    ...{ createdAt: new Date('2026-12-01T06:00:00.000Z'), depositReturnId: null },
  } as unknown as Charge;

  it('is a charge that can be made again exactly as it was', () => {
    expect(rentRow(charge)).toEqual({ ...december, id: 'charge-1' });
    const changed = {
      ...charge,
      ...{ originalAmount: '1500', amount: '774.19', coversThrough: d('2026-12-16') },
      payBy: d('2026-12-20'),
    } as unknown as Charge;
    const kept = rentRow(changed)!;
    expect(kept).toMatchObject({
      ...{ amount: '774.19', originalAmount: '1500.00', coversThrough: '2026-12-16' },
      payBy: '2026-12-20',
    });
    expect(chargeOf(LEASE, kept)).toEqual({
      ...{ id: 'charge-1', leaseId: LEASE, kind: 'RENT', amountCents: 77_419 },
      ...{ originalCents: 150_000, dueDate: d('2026-12-01'), coversThrough: d('2026-12-16') },
      ...{ payBy: d('2026-12-20'), description: rentKey(LEASE, '2026-12'), depositReturnId: null },
    });
    // What was kept before anybody could be given more time doesn't say.
    delete kept.payBy;
    expect(chargeOf(LEASE, kept).payBy).toBeNull();
  });

  it('holds late fees for its own rent, and nothing else', () => {
    const late = { ...charge, kind: 'LATE_FEE' } as Charge;
    expect(rentRow({ ...late, description: lateFeeKey(LEASE, '2026-12') })).toMatchObject({
      kind: 'LATE_FEE',
    });
    expect(rentRow({ ...charge, description: 'prorated:lease-1:2026-12-17' })).not.toBeNull();
    for (const other of [
      { ...late, description: lateFeeKey('lease-2', '2026-12') },
      { ...late, description: 'Late with the keys' },
      { ...charge, description: 'Garage' },
      { ...charge, description: null },
      { ...charge, kind: 'DEPOSIT', description: 'setup:deposit:lease-1' } as Charge,
    ])
      expect(rentRow(other)).toBeNull();
  });
});

describe('what came off', () => {
  const at = ENDED.toISOString();

  it('is what is gone, and what is less than it was', () => {
    const left = cut(november, '750.00', '2026-11-15');
    expect(takenOff([october, november, december], [left, october], ENDED)).toEqual([
      { was: november, left: { amount: '750.00', coversThrough: '2026-11-15' }, at },
      { was: december, left: null, at },
    ]);
    expect(takenOff([october], [october], ENDED)).toEqual([]);
  });

  it('is remembered the way it was at first', () => {
    const half = cut(november, '750.00', '2026-11-15');
    const third = cut(november, '500.00', '2026-11-10');
    const known = [off(november, { amount: '750.00', coversThrough: '2026-11-15' })];
    expect(takenOff([half], [third], UNDONE, known)).toEqual([
      off(november, { amount: '500.00', coversThrough: '2026-11-10' }, UNDONE),
    ]);
    // Somebody had changed the part that was left, so that is what it was.
    const other = { ...half, amount: '700.00' };
    expect(takenOff([other], [], UNDONE, known)).toEqual([off(other, null, UNDONE)]);
  });

  it('stays in mind while other rent comes off', () => {
    const known = [off(december)];
    expect(takenOff([november], [], UNDONE, known)).toEqual([
      off(december),
      off(november, null, UNDONE),
    ]);
    expect(takenOff([november], [november], UNDONE, known)).toEqual(known);
  });
});

describe('rent put back', () => {
  it('is all of it, the way it was', () => {
    const half = cut(november, '750.00', '2026-11-15');
    const taken = [off(december), off(november, { amount: '750.00', coversThrough: '2026-11-15' })];
    expect(again(taken, [october, half])).toEqual([october, november, december]);
  });

  it('can still be paid as late as somebody said since', () => {
    const left = { amount: '750.00', coversThrough: '2026-11-15' };
    const half = cut(november, '750.00', '2026-11-15');
    const until = (payBy: string | null) => ({ ...november, payBy });
    expect(again([off(november, left)], [{ ...half, payBy: '2026-12-10' }])).toEqual([
      until('2026-12-10'),
    ]);
    expect(again([off(until('2026-12-10'), left)], [{ ...half, payBy: null }])).toEqual([
      until(null),
    ]);
  });

  it('leaves alone what somebody changed since', () => {
    const waived = cut(november, '0.00', '2026-11-15');
    const taken = [off(november, { amount: '750.00', coversThrough: '2026-11-15' })];
    expect(again(taken, [waived])).toEqual([waived]);
    // Or removed.
    expect(again(taken, [])).toEqual([]);
    // Or put back by hand.
    expect(again([off(december)], [{ ...december, amount: '100.00' }])).toEqual([
      { ...december, amount: '100.00' },
    ]);
  });

  it('never charges for the same days twice', () => {
    const days = row({ description: 'prorated:lease-1:2026-12-10', dueDate: '2026-12-10' });
    expect(again([off(december)], [november, days])).toEqual([november, days]);
    // The days before the month are no reason.
    const before = { ...days, dueDate: '2026-11-20', coversThrough: '2026-11-30' };
    expect(again([off(december)], [before])).toEqual([before, december]);
  });

  it('is only rent that the lease still charges', () => {
    // The due day is another one by now, or the lease begins later.
    expect(again([off(december)], [november], UNDONE, { rentDueDay: 5 })).toEqual([november]);
    const part = row({ description: 'prorated:lease-1:2026-09-10', dueDate: '2026-09-10' });
    expect(again([off(part)], [])).toEqual([]);
    expect(again([off(part)], [], UNDONE, { startDate: d('2026-09-10') })).toEqual([part]);
    // The days after a part that is charged.
    const first = cut(rent('2026-09'), '435.00', '2026-09-09');
    expect(again([off(part)], [first])).toEqual([first, part]);
  });

  it('brings its late fee along, and only its own', () => {
    const fees = [off(fee('2026-11')), off(fee('2026-12'))];
    expect(again([off(december), ...fees], [october])).toEqual([
      ...[october, december, fee('2026-12')],
    ]);
    // Somebody charged one by hand since.
    const byHand = fee('2026-12', { id: 'by-hand', amount: '50.00', automatic: false });
    expect(again([off(december), ...fees], [byHand])).toEqual([december, byHand]);
  });

  it('is late from now on only if its last day went by while nobody asked for it', () => {
    const asked = (at: string, now: string) =>
      again([off(december, null, new Date(at))], [], new Date(now))[0].createdAt;
    // It was there before its last day, December 6, and is back after it.
    expect(asked('2026-12-06T15:00:00Z', '2026-12-07T15:00:00Z')).toBe('2026-12-07T15:00:00.000Z');
    // It is back on that day, or was late already.
    expect(asked('2026-12-02T15:00:00Z', '2026-12-06T15:00:00Z')).toBe(december.createdAt);
    expect(asked('2026-12-07T15:00:00Z', '2026-12-20T15:00:00Z')).toBe(december.createdAt);
    // A part of it was asked for all along.
    const left = { amount: '750.00', coversThrough: '2026-12-15' };
    const half = cut(december, '750.00', '2026-12-15');
    expect(again([off(december, left)], [half], new Date('2026-12-20T15:00:00Z'))).toEqual([
      december,
    ]);
  });
});
