import { describe, expect, it } from 'vitest';
import {
  dayBefore,
  missingRent,
  monthKey,
  readComing,
  type RentSchedule,
  type RentStep,
} from '@/lib/ledger/core';
import { missingFirstRent } from '@/lib/ledger/lease-setup';
import { repriced } from '@/lib/ledger/reprice';
import { changeDays, withRent, type RentUpdate } from '@/lib/ledger/steps';
import { newRow, type RentRow } from '@/lib/ledger/taken';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const now = new Date('2027-03-10T15:00:00.000Z');

type Lease = RentSchedule & { state: string | null };
/** One year at $1,500, due on the 1st, with five days of grace. */
const lease = (change: Partial<Lease> = {}): Lease => ({
  id: 'L',
  status: 'ACTIVE',
  term: 'FIXED',
  startDate: d('2026-12-01'),
  endDate: d('2027-11-30'),
  monthlyRentCents: 150_000,
  rentDueDay: 1,
  steps: null,
  extras: [],
  lateFeeCents: 7_500,
  graceDays: 5,
  nextStart: null,
  state: 'TX',
  ...change,
});
const step = (from: string, rent: number, dueDay = 1): RentStep => ({
  from: d(from),
  rentCents: rent * 100,
  dueDay,
});

/** The rent of a lease as the app charges it, up to a month. */
function ledger(own: Lease, month = '2027-03', from = monthKey(own.startDate)): RentRow[] {
  const first = from === monthKey(own.startDate) ? missingFirstRent(own, []) : null;
  const rent = missingRent(own, [], from, month);
  return [...(first && !own.chargedFrom ? [first] : []), ...rent].map((charge) => ({
    ...newRow(charge, charge.dueDate),
    id: charge.description,
  }));
}
const fee = (month: string, dueDate: string): RentRow => ({
  id: `fee ${month}`,
  kind: 'LATE_FEE',
  amount: '75.00',
  originalAmount: null,
  dueDate,
  coversThrough: null,
  description: `late-fee:L:${month}`,
  automatic: true,
  createdAt: `${dueDate}T12:00:00.000Z`,
});
const said = (rows: readonly RentRow[]) =>
  rows
    .toSorted((a, b) => a.dueDate.localeCompare(b.dueDate))
    .map(({ dueDate, coversThrough, amount }) => [dueDate, coversThrough, Number(amount)]);

/** The rent after a change, from a day on or all along. */
function changed(
  own: Lease,
  update: Omit<RentUpdate, 'from'> & { from: string | null },
  rows = ledger(own),
  also: Partial<Lease> = {},
) {
  const from = update.from === null ? null : d(update.from);
  const steps = withRent(own, { ...update, from }, now);
  const next = {
    ...own,
    monthlyRentCents: steps[0].rentCents,
    rentDueDay: steps[0].dueDay,
    steps: steps.length > 1 ? steps : null,
    ...also,
  };
  return repriced(next, rows, { was: own, from }, now);
}

describe('rent that is charged already', () => {
  it('is what the lease asks for by now, on the same charge', () => {
    const { rows, stuck } = changed(lease(), { from: '2027-02-01', rentCents: 160_000 });
    expect(said(rows)).toEqual([
      ['2026-12-01', null, 1500],
      ['2027-01-01', null, 1500],
      ['2027-02-01', null, 1600],
      ['2027-03-01', null, 1600],
    ]);
    expect(rows.map(({ id }) => id).sort()).toEqual(
      ledger(lease())
        .map(({ id }) => id)
        .sort(),
    );
    expect(stuck).toBeNull();
    const less = changed(lease(), { from: null, rentCents: 140_000 }).rows;
    expect(said(less).map(([, , amount]) => amount)).toEqual([1400, 1400, 1400, 1400]);
    // Nothing is charged for a month that is still to come.
    const later = changed(lease(), { from: '2027-06-01', rentCents: 160_000 }).rows;
    expect(later).toEqual(ledger(lease()));
  });

  it('stays what a manager made of it, beside what it would be', () => {
    const hand = (amount: string, originalAmount: string) =>
      ledger(lease()).map((row) =>
        row.dueDate === '2027-02-01' ? { ...row, amount, originalAmount } : row,
      );
    const february = (rows: RentRow[]) => {
      const { amount, originalAmount } = rows.find(({ dueDate }) => dueDate === '2027-02-01')!;
      return [amount, originalAmount];
    };
    const raised = { from: null, rentCents: 160_000 };
    expect(february(changed(lease(), raised, hand('1300.00', '1500.00')).rows)).toEqual([
      '1300.00',
      '1600.00',
    ]);
    expect(february(changed(lease(), raised, hand('0.00', '1500.00')).rows)).toEqual([
      '0.00',
      '1600.00',
    ]);
    // It is no change by hand any more once the lease asks for just that.
    expect(february(changed(lease(), raised, hand('1600.00', '1500.00')).rows)).toEqual([
      '1600.00',
      null,
    ]);
  });

  it('is shared by its days where a month is charged in parts', () => {
    const own = lease({ startDate: d('2027-01-16') });
    const parts = ledger(own).flatMap((row): RentRow[] =>
      row.dueDate === '2027-03-01'
        ? [
            { ...row, amount: '725.81', coversThrough: '2027-03-15' },
            { ...row, id: 'rest', amount: '774.19', dueDate: '2027-03-16' },
          ]
        : [row],
    );
    expect(said(changed(own, { from: null, rentCents: 310_000 }, parts).rows)).toEqual([
      ['2027-01-16', null, 1600],
      ['2027-02-01', null, 3100],
      ['2027-03-01', '2027-03-15', 1500],
      ['2027-03-16', null, 1600],
    ]);
    // A month never costs more than its rent, also where one part was changed by hand.
    const hand = parts.map((row) =>
      row.dueDate === '2027-03-01' ? { ...row, amount: '3000.00', originalAmount: '725.81' } : row,
    );
    expect(said(changed(own, { from: null, rentCents: 310_000 }, hand).rows).slice(-2)).toEqual([
      ['2027-03-01', '2027-03-15', 3000],
      ['2027-03-16', null, 100],
    ]);
  });
});

describe('another due day', () => {
  it('moves the months along, with the days before the first of them', () => {
    const { rows } = changed(lease(), { from: null, dueDay: 15 });
    expect(said(rows)).toEqual([
      ['2026-12-01', null, 700],
      ['2026-12-15', null, 1500],
      ['2027-01-15', null, 1500],
      ['2027-02-15', null, 1500],
      ['2027-03-15', null, 1500],
    ]);
    const [first, december] = rows;
    expect([first.description, december.description]).toEqual([
      'prorated:L:2026-12-01',
      'rent:L:2026-12',
    ]);
    // What was charged before is the same charge on another day.
    expect(december.id).toBe('rent:L:2026-12');
    expect(first.createdAt).toBe(now.toISOString());
  });

  it('begins with a month, and its first days are charged by the day', () => {
    const own = lease();
    const { rows } = changed(own, { from: '2027-03-01', dueDay: 15 });
    expect(said(rows).slice(-2)).toEqual([
      ['2027-03-01', null, 750],
      ['2027-03-15', null, 1500],
    ]);
    const other = lease({ startDate: d('2026-12-15'), rentDueDay: 15 });
    const back = changed(other, { from: '2027-02-15', dueDay: 1 });
    expect(said(back.rows)).toEqual([
      ['2026-12-15', null, 1500],
      ['2027-01-15', null, 1500],
      ['2027-02-15', null, 750],
      ['2027-03-01', null, 1500],
    ]);
    // February's rent was due on a day that none is due on by now.
    expect(back.rows.map(({ description }) => description)).not.toContain('rent:L:2027-02');
  });

  it('can be taken back, as if nothing had been', () => {
    const own = lease();
    const turned = changed(own, { from: '2027-02-01', dueDay: 15 }).rows;
    const steps = [step('2026-12-01', 1500), step('2027-02-01', 1500, 15)];
    const back = changed(lease({ steps }), { from: '2027-02-01', dueDay: 1 }, turned);
    expect(said(back.rows)).toEqual(said(ledger(own)));
    // The days on their own were there only for that, so they go with it, changed by hand or not.
    const hand = turned.map((row) =>
      row.description.startsWith('prorated') ? { ...row, originalAmount: '1.00' } : row,
    );
    const again = changed(lease({ steps }), { from: '2027-02-01', dueDay: 1 }, hand);
    expect([said(again.rows), again.stuck]).toEqual([said(ledger(own)), null]);
  });

  it('starts with the same month where the app came later', () => {
    const own = lease({ chargedFrom: d('2027-01-01') });
    const rows = ledger(own, '2027-03', '2027-01');
    const moved = changed(own, { from: null, dueDay: 15 }, rows, { chargedFrom: d('2027-01-15') });
    expect(said(moved.rows).map(([day]) => day)).toEqual([
      '2027-01-15',
      '2027-02-15',
      '2027-03-15',
    ]);
    const other = lease({ rentDueDay: 15, chargedFrom: d('2027-01-15') });
    const back = changed(other, { from: null, dueDay: 1 }, ledger(other, '2027-03', '2027-01'), {
      chargedFrom: d('2027-01-01'),
    });
    expect(said(back.rows).map(([day]) => day)).toEqual(['2027-01-01', '2027-02-01', '2027-03-01']);
    // The same without a first day that was chosen: the ledger can begin with the first payment.
    const paid = changed(
      lease(),
      { from: null, dueDay: 15 },
      ledger(lease(), '2027-03', '2027-01'),
    );
    expect(said(paid.rows).map(([day]) => day)).toEqual(['2027-01-15', '2027-02-15', '2027-03-15']);
  });

  it('charges from the first days on where those were free', () => {
    const own = lease({ startDate: d('2026-12-10'), prorateFirstMonth: false });
    expect(said(ledger(own))[0]).toEqual(['2027-01-01', null, 1500]);
    const rows = said(changed(own, { from: null, dueDay: 15 }).rows);
    expect(rows.map(([day]) => day)).toEqual([
      '2026-12-15',
      '2027-01-15',
      '2027-02-15',
      '2027-03-15',
    ]);
  });

  it('has rent that a manager changed ahead the way they made it', () => {
    const march = { amount: '1200.00', payBy: '2027-03-25' };
    const own = lease({ coming: readComing({ 'rent:L:2027-03': march }) });
    // Nobody was charged for March yet.
    const { rows, stuck } = changed(own, { from: '2027-02-01', dueDay: 5 }, ledger(own, '2027-02'));
    expect(stuck).toBeNull();
    expect(rows.find(({ description }) => description === 'rent:L:2027-03')).toMatchObject({
      ...{ amount: '1200.00', originalAmount: '1500.00' },
      ...{ dueDate: '2027-03-05', payBy: '2027-03-25' },
    });
    expect(rows.find(({ description }) => description === 'rent:L:2027-02')).toMatchObject({
      ...{ amount: '1500.00', originalAmount: null, dueDate: '2027-02-05', payBy: null },
    });
  });

  it('says which charge a manager has to look at first', () => {
    const own = lease({ startDate: d('2026-12-15'), rentDueDay: 15 });
    const hand = ledger(own).map((row) =>
      row.dueDate === '2027-02-15' ? { ...row, amount: '1000.00', originalAmount: '1500.00' } : row,
    );
    const { stuck } = changed(own, { from: '2027-02-15', dueDay: 1 }, hand);
    expect(stuck?.dueDate).toBe('2027-02-15');
    // Where that month is still charged, it stays what they made of it.
    const kept = changed(own, { from: null, dueDay: 20 }, hand);
    expect(kept.stuck).toBeNull();
    expect(kept.rows.find(({ description }) => description === 'rent:L:2027-02')).toMatchObject({
      amount: '1000.00',
      originalAmount: '1500.00',
      dueDate: '2027-02-20',
    });
    // So is rent to come that they changed ahead.
    const coming = readComing({ 'rent:L:2027-04': { amount: '1000.00', payBy: null } });
    const ahead = { ...own, coming };
    const moved = (from: string | null, dueDay: number) =>
      changed(ahead, { from, dueDay }).stuck?.dueDate;
    expect(moved('2027-04-15', 1)).toBe('2027-04-15');
    expect(moved('2027-05-15', 1)).toBeUndefined();
    expect(moved(null, 20)).toBeUndefined();
  });
});

describe('the first and the last month', () => {
  const own = lease({ startDate: d('2027-01-16'), endDate: d('2027-03-15') });
  const both = ledger(own);
  const says = (was: Lease, change: Partial<Lease>, rows: RentRow[]) =>
    said(repriced({ ...was, ...change }, rows, { was }, now).rows);

  it('is by the day or not, as the lease says', () => {
    expect(said(both)).toEqual([
      ['2027-01-16', null, 774.19],
      ['2027-02-01', null, 1500],
      ['2027-03-01', '2027-03-15', 725.81],
    ]);
    const free = says(own, { prorateFirstMonth: false }, both);
    expect(free.map(([day]) => day)).toEqual(['2027-02-01', '2027-03-01']);
    const without = { ...own, prorateFirstMonth: false };
    expect(says(without, { prorateFirstMonth: true }, ledger(without))).toEqual(said(both));
    expect(says(own, { prorateLastMonth: false }, both).at(-1)).toEqual(['2027-03-01', null, 1500]);
    expect(says(own, {}, both)).toEqual(said(both));
  });

  it('asks nobody for first days from before the app', () => {
    const later = lease({
      startDate: d('2026-12-10'),
      prorateFirstMonth: false,
      chargedFrom: d('2027-02-01'),
    });
    const rows = ledger(later, '2027-03', '2027-02');
    expect(says(later, { prorateFirstMonth: true }, rows)).toEqual(said(rows));
    // Nor where the ledger only began later. One that starts this month is charged at once.
    const paid = { ...later, chargedFrom: null };
    expect(says(paid, { prorateFirstMonth: true }, rows)).toEqual(said(rows));
    const soon = lease({ startDate: d('2027-03-20'), prorateFirstMonth: false });
    expect(says(soon, { prorateFirstMonth: true }, [])).toEqual([['2027-03-20', null, 580.65]]);
  });

  it('leaves a month alone that goes on after its first part', () => {
    const onward = lease({ endDate: d('2027-02-14'), term: 'FIXED_THEN_MONTHLY' });
    const parts = ledger(onward).flatMap((row): RentRow[] =>
      row.dueDate === '2027-02-01'
        ? [
            { ...row, amount: '750.00', coversThrough: '2027-02-14' },
            { ...row, id: 'rest', amount: '750.00', dueDate: '2027-02-15' },
          ]
        : [row],
    );
    expect(says(onward, { prorateLastMonth: false }, parts)).toEqual(said(parts));
  });
});

describe('when it was asked for', () => {
  const at = (rows: readonly RentRow[], day: string) =>
    rows.find(({ dueDate }) => dueDate === day)!.createdAt.slice(0, 10);

  it('is today for a raise that comes after the last day to pay', () => {
    const { rows } = changed(lease(), { from: '2027-02-01', rentCents: 160_000 });
    expect([at(rows, '2027-02-01'), at(rows, '2027-03-01')]).toEqual(['2027-03-10', '2027-03-10']);
    expect(at(rows, '2027-01-01')).toBe('2027-01-01');
    const less = changed(lease(), { from: '2027-02-01', rentCents: 140_000 }).rows;
    expect(at(less, '2027-02-01')).toBe('2027-02-01');
    // There is still time for it.
    const patient = changed(lease({ graceDays: 9 }), { from: '2027-03-01', rentCents: 160_000 });
    expect(at(patient.rows, '2027-03-01')).toBe('2027-03-01');
  });

  it('stays what it was where that month was late anyway', () => {
    const rows = [...ledger(lease()), fee('2027-02', '2027-02-07')];
    const raised = changed(lease(), { from: '2027-02-01', rentCents: 160_000 }, rows).rows;
    const rent = raised.filter(({ kind }) => kind === 'RENT');
    expect([at(rent, '2027-02-01'), at(rent, '2027-03-01')]).toEqual(['2027-02-01', '2027-03-10']);
    expect(raised.filter(({ kind }) => kind === 'LATE_FEE')).toEqual(rows.slice(-1));
  });

  it('is today for rent that is due sooner than it was', () => {
    const own = lease({ startDate: d('2026-12-15'), rentDueDay: 15 });
    const { rows } = changed(own, { from: null, dueDay: 1 });
    expect(at(rows, '2027-03-01')).toBe('2027-03-10');
    const later = changed(lease(), { from: null, dueDay: 15 }).rows;
    expect(at(later, '2027-03-15')).toBe('2027-03-01');
  });
});

describe('any change', () => {
  it('comes to what the lease would have charged by itself', () => {
    let state = 20_270_310;
    const below = (limit: number) => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((state / 2_147_483_648) * limit);
    };
    const day = (months: number) => new Date(Date.UTC(2026, months, 1 + below(28)));
    const text = (rows: readonly RentRow[]) =>
      rows
        .map((row) => [row.description, row.dueDate, row.coversThrough, row.amount].join(' '))
        .sort();
    let turned = 0;
    for (let round = 0; round < 600; round++) {
      const startDate = day(6 + below(6));
      let own = lease({
        startDate,
        endDate: dayBefore(day(13 + below(10))),
        term: below(2) ? 'FIXED' : 'FIXED_THEN_MONTHLY',
        rentDueDay: 1 + below(28),
        prorateFirstMonth: below(4) > 0,
        prorateLastMonth: below(4) > 0,
      });
      let rows = ledger(own);
      const about = [JSON.stringify(own), ...text(rows)];
      for (let change = 1 + below(3); change > 0; change--) {
        const was = own;
        const days = changeDays(was, startDate, now);
        const isRent = below(5) > 0;
        const from = below(3) && days.length ? days[below(days.length)] : null;
        const update: RentUpdate = {
          from,
          ...(below(2) && { rentCents: 100_000 + below(900) * 100 }),
          ...(below(2) && { dueDay: 1 + below(28) }),
        };
        const steps = isRent ? withRent(was, update, now) : null;
        own = {
          ...was,
          ...(steps && {
            steps: steps.length > 1 ? steps : null,
            monthlyRentCents: steps[0].rentCents,
            rentDueDay: steps[0].dueDay,
          }),
          ...(below(4) === 0 && { prorateFirstMonth: !was.prorateFirstMonth }),
          // By the day from now on, it is cut where the end of the lease is looked at.
          ...(below(4) === 0 && { prorateLastMonth: false }),
        };
        if (own.steps?.some(({ dueDay }) => dueDay !== own.rentDueDay)) turned++;
        rows = repriced(own, rows, { was, from: isRent ? from : undefined }, now).rows;
        about.push(`${JSON.stringify(isRent && update)} → ${JSON.stringify(own)}`);
        expect(text(rows), about.join('\n')).toEqual(text(ledger(own)));
        expect(new Set(rows.map(({ id }) => id)).size).toBe(rows.length);
      }
    }
    expect(turned).toBeGreaterThan(200);
  });
});
