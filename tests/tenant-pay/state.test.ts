import { describe, expect, it } from 'vitest';
import type { LedgerCharge, LedgerPayment } from '../../src/lib/ledger/core';
import { buildAmountDue, lastRentPaid } from '../../src/lib/tenant-pay/core';
import { nearDay, rentState } from '../../src/lib/tenant-pay/state';

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);
const RENT = 198_000;
const rent = (month: string, amountCents = RENT): LedgerCharge => ({
  id: `rent-${month}`,
  leaseId: 'lease-1',
  kind: 'RENT',
  amountCents,
  dueDate: d(`${month}-01`),
  description: `rent:lease-1:${month}`,
});
const other = (
  kind: LedgerCharge['kind'],
  dueDate: string,
  amountCents: number,
  description: string,
): LedgerCharge => ({
  id: `${kind}-${dueDate}`,
  leaseId: 'lease-1',
  kind,
  amountCents,
  dueDate: d(dueDate),
  description,
});
const paid = (
  amountCents: number,
  day = '2026-12-01',
  status: LedgerPayment['status'] = 'SUCCEEDED',
): LedgerPayment => ({
  id: `${day}-${amountCents}`,
  leaseId: 'lease-1',
  amountCents,
  status,
  paidAt: status === 'PENDING' ? null : d(day),
  createdAt: d(day),
});

/** How a tenant with these charges and payments stands on a day. */
const on = (
  day: string,
  charges: LedgerCharge[],
  payments: LedgerPayment[] = [],
  more: Partial<Parameters<typeof rentState>[0]> = {},
) =>
  rentState(
    {
      amountDue: buildAmountDue(charges, payments),
      graceDays: 5,
      over: false,
      settled: lastRentPaid([{ charges, payments }]),
      next: null,
      ...more,
    },
    new Date(`${day}T17:00:00Z`),
  );

describe('how the rent stands', () => {
  const [december, january] = [rent('2026-12'), rent('2027-01')];

  it('is paid, with the next one to pay ahead', () => {
    expect(on('2026-12-25', [december, january], [paid(RENT)])).toEqual({
      mark: 'paid',
      title: 'December is paid',
      line: 'Next: $1,980 on January 1',
      pay: 'Pay January',
    });
  });

  it('is paid ahead: the next one is known before it is charged', () => {
    const both = [paid(RENT), paid(RENT, '2026-12-25')];
    const state = (next: { dueDate: Date; amountCents: number } | null) =>
      on('2026-12-25', [december, january], both, { next });
    expect(state({ dueDate: d('2027-02-01'), amountCents: 204_000 })).toEqual({
      mark: 'paid',
      title: 'January is paid',
      line: 'Next: $2,040 on February 1',
      pay: null,
    });
    // The last one of a lease.
    expect(state(null).line).toBe('Nothing else is due');
  });

  it('is due until the grace period is over, and late from the day after', () => {
    const state = (day: string, graceDays = 5) =>
      on(day, [december, january], [paid(RENT)], { graceDays });
    expect(state('2027-01-01')).toEqual({
      mark: 'soon',
      title: 'January is due',
      line: '$1,980 by January 6',
      pay: 'Pay January',
    });
    expect(state('2027-01-06').line).toBe('$1,980 today');
    expect(state('2027-01-07')).toEqual({
      mark: 'late',
      title: 'January is late',
      line: '$1,980 was due January 1',
      pay: 'Pay January',
    });
    expect(state('2027-01-01', 0).line).toBe('$1,980 today');
    expect(state('2027-01-02', 0).mark).toBe('late');
  });

  it('says “today” on the last day to pay where they are, and is late by the day in UTC', () => {
    const at = (moment: string, zone?: string, graceDays = 5) =>
      rentState(
        {
          amountDue: buildAmountDue([december, january], [paid(RENT)]),
          ...{ graceDays, over: false, settled: null, next: null },
        },
        new Date(moment),
        zone,
      );
    // The evening before the last day, in Chicago.
    expect(at('2027-01-06T02:00:00Z', 'America/Chicago').line).toBe('$1,980 by January 6');
    expect(at('2027-01-06T02:00:00Z').line).toBe('$1,980 today');
    expect(at('2027-01-06T18:00:00Z', 'America/Chicago').line).toBe('$1,980 today');
    expect(at('2027-01-07T02:00:00Z', 'America/Chicago').mark).toBe('late');
    // Rent for January can be paid from midnight in UTC on, which is still December there.
    expect(at('2027-01-01T02:00:00Z', 'America/Chicago', 0).line).toBe('$1,980 by January 1');
    // The day after that has begun further east, but it isn't late yet.
    expect(at('2027-01-06T11:00:00Z', 'Pacific/Kiritimati')).toMatchObject({
      ...{ mark: 'soon', line: '$1,980 today' },
    });
  });

  it('goes by the day until which they can pay', () => {
    const later = { ...december, payBy: d('2026-12-20') };
    expect(on('2026-12-10', [later])).toMatchObject({
      ...{ mark: 'soon', title: 'December is due', line: '$1,980 by December 20' },
    });
    expect(on('2026-12-20', [later])).toMatchObject({ mark: 'soon', line: '$1,980 today' });
    expect(on('2026-12-21', [later])).toMatchObject({
      ...{ mark: 'late', title: 'December is late', line: '$1,980 was due December 20' },
    });
    // The days of grace are not on top of it, and never taken away by it.
    const sooner = { ...december, payBy: d('2026-12-03') };
    expect(on('2026-12-06', [sooner])).toMatchObject({ mark: 'soon', line: '$1,980 today' });
    const ahead = { ...january, payBy: d('2027-01-20') };
    expect(on('2026-12-25', [december, ahead], [paid(RENT)])).toMatchObject({
      ...{ title: 'December is paid', line: 'Next: $1,980 on January 20' },
    });
    // Together with something that is due sooner, that is the next day to pay something.
    const key = other('OTHER', '2027-01-10', 7_500, 'Lost key');
    expect(on('2026-12-25', [december, ahead, key], [paid(RENT)]).line).toBe(
      'Next: $2,055 on January 10',
    );
  });

  it('calls rent that somebody added by its name, not by its month', () => {
    const garage = { ...other('RENT', '2026-12-15', 9_000, 'Garage'), id: 'garage' };
    expect(on('2026-12-15', [december, garage], [paid(RENT)])).toMatchObject({
      ...{ title: '$90 is due', line: 'Garage', pay: 'Pay $90' },
    });
    expect(on('2026-12-15', [{ ...garage, description: null }])).toMatchObject({ line: 'Rent' });
    // It isn't the month that is paid, either.
    expect(on('2026-12-15', [garage], [paid(9_000)]).title).toBe('Nothing due');
  });

  it('counts only what is left', () => {
    const some = [paid(RENT), paid(100_000, '2027-01-01')];
    expect(on('2027-01-03', [december, january], some)).toMatchObject({
      title: 'January is due',
      line: '$980 by January 6',
      pay: 'Pay January',
    });
  });

  it('names everything there is to pay, and how much that is together', () => {
    const fee = other('LATE_FEE', '2026-12-07', 7_500, 'late-fee:lease-1:2026-12');
    expect(on('2026-12-10', [december, fee])).toEqual({
      mark: 'late',
      title: '$2,055 is late',
      line: 'December rent and late fee',
      pay: 'Pay $2,055',
    });
    // Not all of it is late.
    expect(on('2027-01-02', [december, fee, january])).toEqual({
      mark: 'late',
      title: '$4,035 is due',
      line: 'December rent, late fee, and January rent',
      pay: 'Pay $4,035',
    });
    // The fee alone.
    expect(on('2026-12-10', [december, fee], [paid(RENT)])).toMatchObject({
      mark: 'late',
      title: '$75 is late',
      line: 'Late fee',
    });
  });

  it('is on its way, and never asked for again', () => {
    const sent = paid(RENT, '2027-01-01', 'PENDING');
    expect(on('2027-01-03', [december, january], [paid(RENT), sent])).toEqual({
      mark: 'way',
      title: 'January is on its way',
      line: '$1,980 from your bank',
      pay: null,
    });
    // Only a part of it.
    const part = paid(100_000, '2027-01-01', 'PENDING');
    expect(on('2027-01-03', [december, january], [paid(RENT), part])).toMatchObject({
      mark: 'soon',
      line: '$980 by January 6',
    });
  });

  it('starts with what is due at the move-in', () => {
    const deposit = other('DEPOSIT', '2027-01-01', RENT, 'setup:deposit:lease-1');
    expect(on('2026-12-25', [january, deposit])).toEqual({
      mark: 'plain',
      title: '$3,960 due January 1',
      line: 'January rent and security deposit',
      pay: 'Pay $3,960',
    });
    expect(on('2027-01-01', [january, deposit])).toMatchObject({
      mark: 'soon',
      title: '$3,960 is due',
      line: 'January rent and security deposit',
    });
  });

  it('is nothing before anything was charged', () => {
    expect(on('2026-12-25', [])).toEqual({
      mark: 'plain',
      title: 'Nothing due',
      line: '',
      pay: null,
    });
    const next = { dueDate: d('2027-03-01'), amountCents: RENT };
    expect(on('2026-12-25', [], [], { next }).line).toBe('Next: $1,980 on March 1');
  });

  it('is a balance once they have moved out', () => {
    const cleaning = other('OTHER', '2026-12-20', 64_200, 'Cleaning');
    const state = (payments: LedgerPayment[]) =>
      on('2026-12-25', [december, cleaning], payments, { over: true });
    expect(state([paid(RENT)])).toEqual({
      mark: 'late',
      title: '$642 left to pay',
      line: 'Cleaning',
      pay: 'Pay $642',
    });
    expect(state([paid(RENT), paid(64_200, '2026-12-24', 'PENDING')])).toMatchObject({
      mark: 'way',
      title: '$642 is on its way',
      pay: null,
    });
    expect(state([paid(RENT), paid(64_200, '2026-12-24')])).toMatchObject({
      mark: 'paid',
      title: 'All paid',
      line: '',
    });
  });
});

it('says the year of a day only where it is needed', () => {
  const now = d('2026-12-25');
  expect(nearDay(d('2027-02-01'), now)).toBe('February 1');
  expect(nearDay(d('2026-03-31'), now)).toBe('March 31');
  expect(nearDay(d('2028-03-31'), now)).toBe('March 31, 2028');
});
