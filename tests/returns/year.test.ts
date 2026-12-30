import { describe, expect, it } from 'vitest';
import { aheadOf, rentAhead, type RunningLease } from '@/lib/returns/ahead';
import {
  computeReturns,
  formatRate,
  portfolioReturns,
  rateNote,
  type ReturnsInput,
} from '@/lib/returns/core';
import { buildReturnsCsv } from '@/lib/returns/csv';
import { standingOf } from '@/lib/worth/core';
import {
  byKind,
  isNew,
  ratesOver,
  twelveFrom,
  type Ahead,
  type Costs,
  type OtherIncome,
  type Records,
} from '@/lib/returns/year';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const each = (months: string[], cents: number) =>
  Object.fromEntries(months.map((month) => [month, cents]));

/** It is December 2026, and the first rent came in October. */
const NOW = '2026-12';
const months = twelveFrom('2026-01');
const ahead = (over: Partial<Ahead> = {}): Ahead => ({
  month: NOW,
  rent: each(twelveFrom(NOW), 200_000),
  loans: each(twelveFrom(NOW), 90_000),
  costs: {},
  ...over,
});
const house = (over: Partial<Records> = {}): Records => ({
  first: '2026-10',
  rent: { '2026-10': 200_000, '2026-11': 200_000, '2026-12': 200_000 },
  costs: {},
  loans: { '2026-10': 90_000, '2026-11': 90_000, '2026-12': 90_000 },
  ahead: ahead(),
  ...over,
});
const yearOf = (over?: Partial<Records>, shown = months) => ratesOver(shown, house(over)).year;

describe('the year of a property with fewer than twelve months of records', () => {
  it('goes on with the rent of today', () => {
    expect(yearOf()).toEqual({
      incomeCents: 12 * 200_000,
      expensesCents: 0,
      debtServiceCents: 12 * 90_000,
    });
    const rent = (paid: Record<string, number>) => yearOf({ rent: paid })?.incomeCents;
    // This month isn't over: nothing or a part of it can be paid yet, or more than its rent.
    expect(rent({ '2026-10': 200_000, '2026-11': 200_000 })).toBe(12 * 200_000);
    expect(rent({ '2026-10': 200_000, '2026-11': 200_000, '2026-12': 50_000 })).toBe(12 * 200_000);
    expect(rent({ '2026-10': 200_000, '2026-11': 200_000, '2026-12': 230_000 })).toBe(2_430_000);
    // November is over, and nobody paid.
    expect(rent({ '2026-10': 200_000, '2026-12': 200_000 })).toBe(11 * 200_000);
  });

  it('goes on with costs that came in two months, at their average', () => {
    const costs = (all: Records['costs']) => yearOf({ costs: all })?.expensesCents;
    expect(costs({ UTILITIES: each(['2026-10', '2026-11', '2026-12'], 10_000) })).toBe(120_000);
    // Not entered yet for this month.
    expect(costs({ UTILITIES: each(['2026-10', '2026-11'], 10_000) })).toBe(120_000);
    expect(costs({ UTILITIES: { '2026-10': 8_000, '2026-11': 12_000, '2026-12': 13_000 } })).toBe(
      33_000 + 9 * 11_000,
    );
    expect(costs({ TAXES: each(['2026-10', '2026-12'], 60_000) })).toBe(120_000 + 9 * 40_000);
    // One bill is for a year, and what broke is repaired.
    expect(costs({ INSURANCE: { '2026-10': 150_000 } })).toBe(150_000);
    expect(costs({ OTHER: { '2026-12': 7_000 } })).toBe(7_000);
    expect(costs({ REPAIRS: { '2026-10': 800_000, '2026-11': 500_000, '2026-12': 1_000 } })).toBe(
      1_301_000,
    );
  });

  it('knows the bills that are entered for later, and what a year was said to cost', () => {
    const taxes = { '2026-11': 100_000, '2027-05': 110_000, '2027-10': 120_000 };
    // October is in the next year.
    expect(yearOf({ costs: { TAXES: taxes } })?.expensesCents).toBe(210_000);
    const said = (cents: number, costs: Records['costs'] = {}) =>
      yearOf({ costs, ahead: ahead({ costs: { TAXES: cents, UTILITIES: 0 } }) })?.expensesCents;
    expect(said(480_000)).toBe(480_000);
    expect(said(480_000, { TAXES: { '2026-11': 230_000 } })).toBe(480_000);
    expect(said(480_000, { TAXES: { '2026-11': 510_000 } })).toBe(510_000);
    expect(said(480_000, { INSURANCE: { '2026-11': 20_000 } })).toBe(500_000);
  });

  it('knows when a cost comes back, and adds it to what else there is', () => {
    const three = ['2026-10', '2026-11', '2026-12'];
    const later = twelveFrom('2027-01').slice(0, 11);
    const spent = (
      costs: Records['costs'],
      entered: Costs,
      due: Costs,
      said: Ahead['costs'] = {},
    ) =>
      yearOf({ costs, ahead: ahead({ costs: said, returning: { entered, due } }) })?.expensesCents;
    // Every month, from the first one on.
    const hoa = { HOA: each(three, 12_000) };
    expect(spent(hoa, hoa, { HOA: each(later, 12_000) })).toBe(12 * 12_000);
    // Its price goes up.
    expect(spent(hoa, hoa, { HOA: each(later, 13_000) })).toBe(3 * 12_000 + 9 * 13_000);
    // Once so far, and again in January and April: also repairs, which nobody else knows of.
    const pest = { REPAIRS: { '2026-10': 9_000 } };
    const again = { REPAIRS: { '2027-01': 9_000, '2027-04': 9_000 } };
    expect(spent(pest, pest, again)).toBe(27_000);
    // It is over: it doesn't go on, although it came in three months.
    expect(spent(hoa, hoa, {})).toBe(3 * 12_000);
    // What is paid by hand of the same kind goes on at its average.
    const water = { UTILITIES: each(three, 5_000) };
    const both = { UTILITIES: { '2026-10': 5_000 + 4_000, '2026-11': 5_000 + 6_000 } };
    expect(
      spent(
        both,
        { UTILITIES: each(['2026-10', '2026-11'], 5_000) },
        { UTILITIES: each(['2026-12', ...later], 5_000) },
      ),
    ).toBe(12 * 5_000 + 12 * 5_000);
    // One that is dated ahead comes on top.
    const bill = { UTILITIES: { ...water.UTILITIES, '2027-03': 70_000 } };
    expect(spent(bill, water, { UTILITIES: each(later, 5_000) })).toBe(12 * 5_000 + 70_000);
    // The same was said with the property: it counts once.
    expect(spent(hoa, hoa, { HOA: each(later, 12_000) }, { HOA: 140_000 })).toBe(144_000);
    expect(spent(hoa, hoa, { HOA: each(later, 12_000) }, { HOA: 150_000 })).toBe(150_000);
    // Nothing is entered before today.
    expect(spent({}, {}, { HOA: each(['2026-12', ...later], 12_000) })).toBe(10 * 12_000);
  });

  it('goes on with what else comes in, as it does with costs', () => {
    const three = ['2026-10', '2026-11', '2026-12'];
    const later = twelveFrom('2027-01').slice(0, 11);
    /** What the year brings in besides its rent. */
    const earned = (otherIncome: OtherIncome, known: Partial<Ahead> = {}) =>
      yearOf({ otherIncome, ahead: ahead(known) })!.incomeCents - 12 * 200_000;
    expect(earned({})).toBe(0);
    expect(earned({ LAUNDRY: { '2026-10': 8_000, '2026-11': 12_000 } })).toBe(12 * 10_000);
    // Somebody paid one fee, and gives something next year.
    expect(earned({ FEES: { '2026-11': 4_500 } })).toBe(4_500);
    expect(earned({ FEES: { '2027-09': 4_500 }, OTHER: { '2027-10': 900 } })).toBe(4_500);
    // A space that is let comes back until somebody gives it up.
    const space = { PARKING: each(three, 12_000) };
    const back = (due: OtherIncome) => ({ returningIncome: { entered: space, due } });
    expect(earned(space, back({ PARKING: each(later, 12_000) }))).toBe(12 * 12_000);
    expect(earned(space, back({}))).toBe(3 * 12_000);
    // What a year was said to bring in counts as long as it is more than all of it together.
    const all = { ...space, FEES: { '2026-11': 4_500 } };
    expect(earned(all, { ...back({}), otherIncome: 40_000 })).toBe(40_500);
    expect(earned(all, { ...back({}), otherIncome: 41_000 })).toBe(41_000);
    // None of it is a cost.
    expect(yearOf({ otherIncome: all })).toMatchObject({ expensesCents: 0 });
  });

  it('leaves improvements out', () => {
    const costs = { IMPROVEMENTS: { '2026-10': 900_000, '2026-11': 900_000 } };
    expect(yearOf({ costs })?.expensesCents).toBe(0);
  });

  it('adds up what a kind of cost came to in a month', () => {
    const at = (month: string, cents: number) => ({ category: 'HOA' as const, month, cents });
    expect(byKind([at('2026-10', 1), at('2026-11', 2), at('2026-10', 3)])).toEqual({
      HOA: { '2026-10': 4, '2026-11': 2 },
    });
  });

  it('takes the loan payments that fall due', () => {
    // The one of this month is due in a few days.
    expect(yearOf({ loans: { '2026-10': 90_000, '2026-11': 90_000 } })?.debtServiceCents).toBe(
      12 * 90_000,
    );
    // Paid off in February.
    const loans = { '2026-12': 90_000, '2027-01': 90_000, '2027-02': 90_000 };
    expect(yearOf({ ahead: ahead({ loans }) })?.debtServiceCents).toBe(5 * 90_000);
  });

  it('is the next one where nothing is recorded, if somebody rents it', () => {
    const none = { first: undefined, rent: {}, loans: {} };
    expect(yearOf(none)).toEqual({
      incomeCents: 12 * 200_000,
      expensesCents: 0,
      debtServiceCents: 12 * 90_000,
    });
    // Only a bill for January is entered.
    const bill = { ...none, first: '2027-01', costs: { TAXES: { '2027-01': 30_000 } } };
    expect(yearOf(bill)).toMatchObject({ incomeCents: 12 * 200_000, expensesCents: 30_000 });
    const empty = { ...none, ahead: ahead({ rent: each(twelveFrom(NOW), 0) }) };
    expect(yearOf(empty)).toBeNull();
    // A space is let there from January on.
    const space = {
      entered: {},
      due: { PARKING: each(twelveFrom('2027-01').slice(0, 11), 5_000) },
    };
    const let_ = { ...none, ahead: { ...empty.ahead, returningIncome: space } };
    expect(yearOf(let_)).toMatchObject({ incomeCents: 11 * 5_000 });
    // What it cost before anybody rented it is known.
    const early = { ...empty, first: '2026-11', costs: { REPAIRS: { '2026-11': 400_000 } } };
    expect(yearOf(early)).toMatchObject({ incomeCents: 0, expensesCents: 400_000 });
  });

  it('is needed until there are twelve months', () => {
    expect(yearOf({ first: '2026-02' })).not.toBeNull();
    expect(yearOf({ first: '2026-01' })).toBeNull();
    expect(yearOf({ first: '2020-05' })).toBeNull();
    expect([isNew('2026-02', NOW), isNew('2026-01', NOW), isNew(undefined, NOW)]).toEqual([
      true,
      false,
      true,
    ]);
    expect(yearOf({ ahead: undefined })).toBeNull();
  });

  it('needs all of its records, until today', () => {
    expect(yearOf({}, ['2026-10', '2026-11', '2026-12'])).not.toBeNull();
    expect(yearOf({}, [...twelveFrom('2025-01'), ...months])).toEqual(yearOf());
    // Some months of it, or months that are over, are what they were.
    for (const shown of [['2026-12'], ['2026-11', '2026-12'], ['2026-10', '2026-11']])
      expect(yearOf({}, shown)).toBeNull();
    expect(ratesOver(['2026-12'], house()).recorded).toEqual({
      months: 1,
      debtServiceCents: 90_000,
    });
  });
});

describe('what is known of the next months', () => {
  const lease = (over: Partial<RunningLease> = {}): RunningLease => ({
    unitId: 'a',
    monthlyRent: '2000.00',
    rentDueDay: 1,
    rentSteps: null,
    rentExtras: null,
    startDate: d('2026-03-01'),
    endDate: d('2027-02-28'),
    term: 'FIXED',
    ...over,
  });
  const rents = (...leases: RunningLease[]) => Object.values(rentAhead(leases, NOW));

  it('is the rent of the leases there are, from the month they begin in', () => {
    expect(rentAhead([lease()], NOW)).toEqual(each(twelveFrom(NOW), 200_000));
    const later = lease({ startDate: d('2027-02-15'), endDate: d('2028-02-14') });
    expect(rents(later)).toEqual([0, 0, ...Array(10).fill(200_000)]);
    const next = lease({
      monthlyRent: '2100.50',
      startDate: d('2027-03-01'),
      endDate: d('2028-02-29'),
    });
    expect(rents(lease(), next)).toEqual([...Array(3).fill(200_000), ...Array(9).fill(210_050)]);
    const other = lease({ unitId: 'b', monthlyRent: '900', term: 'MONTHLY' });
    expect(rents(lease(), other)).toEqual(Array(12).fill(290_000));
    expect(rents()).toEqual(Array(12).fill(0));
  });

  it('is what falls due on the loans, and what a year was said to cost', () => {
    const property = {
      purchasePrice: '300000',
      loanAmount: null,
      roiInputs: {
        version: 1,
        input: {
          income: { otherMonthlyIncome: 45.5 },
          expenses: {
            propertyTax: 4800,
            insurance: 1500.5,
            maintenancePercent: 5,
            propertyManagement: 1200,
            propertyManagementPercent: 10,
            utilitiesMonthly: 40,
            hoaMonthly: 100,
            otherExpenses: 60,
          },
        },
        options: {},
      },
    };
    const loan = {
      monthlyCents: 90_000,
      firstPaymentOn: d('2027-01-31'),
      lastPaymentOn: d('2027-03-31'),
    };
    const known = aheadOf(property, [lease()], [loan], NOW);
    expect(known).toMatchObject({ month: NOW, rent: each(twelveFrom(NOW), 200_000) });
    expect(Object.values(known.loans)).toEqual([0, 90_000, 90_000, 90_000, ...Array(8).fill(0)]);
    expect(known.costs).toEqual({
      TAXES: 480_000,
      INSURANCE: 150_050,
      // 5% of the rent of $24,000, and the amount before the percentage.
      REPAIRS: 120_000,
      MANAGEMENT: 120_000,
      UTILITIES: 48_000,
      HOA: 120_000,
      COMMISSIONS: 0,
      OTHER: 6_000,
    });
    expect(known.otherIncome).toBe(12 * 4_550);
    const nothing = aheadOf({ ...property, roiInputs: null }, [], [], NOW);
    expect(Object.values(nothing.costs)).toEqual(Array(8).fill(0));
    expect(nothing.otherIncome).toBe(0);
    // What comes back is known from the entries themselves.
    const back = { returning: { entered: {}, due: {} }, returningIncome: { entered: {}, due: {} } };
    expect(aheadOf(property, [], [], NOW, back)).toMatchObject(back);
  });

  it('is put together from sums by month', () => {
    expect(
      byKind([
        { category: 'TAXES', month: '2026-10', cents: 1 },
        { category: 'REPAIRS', month: '2026-10', cents: 2 },
        { category: 'TAXES', month: '2026-12', cents: 3 },
      ]),
    ).toEqual({ TAXES: { '2026-10': 1, '2026-12': 3 }, REPAIRS: { '2026-10': 2 } });
  });
});

describe('an estimated rate', () => {
  const price = { purchasePriceCents: 30_000_000, downPaymentCents: 9_000_000, mortgaged: true };
  const rates = (over: Partial<ReturnsInput> = {}, records: Partial<Records> = {}) =>
    computeReturns({
      incomeCents: 600_000,
      expensesCents: 0,
      ...ratesOver(months, house(records)),
      ...price,
      ...over,
    });

  it('is made of the year, while the amounts stay what they were', () => {
    const metrics = rates({}, { costs: { INSURANCE: { '2026-10': 150_000 } } });
    expect(metrics).toMatchObject({
      incomeCents: 600_000,
      cashFlowCents: 330_000,
      rateMonths: 12,
      estimated: 'all',
    });
    expect(metrics.capRate).toBeCloseTo(2_250_000 / 30_000_000, 8);
    expect(metrics.cashOnCash).toBeCloseTo((2_250_000 - 1_080_000) / 9_000_000, 8);
    // With 3% of the price.
    expect(metrics.roi).toBeCloseTo((2_250_000 - 1_080_000 + 900_000) / 9_000_000, 8);
  });

  it('says that it is one', () => {
    const estimate = rates();
    expect(formatRate(estimate.capRate, estimate)).toBe('≈8.0%');
    expect(rateNote(estimate)).toBe('12 months, estimated');
    const old = rates({}, { first: '2020-01' });
    expect([formatRate(old.capRate, old), rateNote(old)]).toEqual(['2.0%', undefined]);
    // Without a price there is no rate that could be one.
    const unknown = rates({ purchasePriceCents: null, downPaymentCents: null });
    expect([formatRate(unknown.capRate, unknown), rateNote(unknown)]).toEqual(['—', undefined]);
    expect(unknown.estimated).toBe('none');

    const some = portfolioReturns([estimate, old, unknown]);
    expect(some).toMatchObject({ estimated: 'some', rateMonths: 12 });
    expect([formatRate(some.capRate, some), rateNote(some)]).toEqual(['≈5.0%', 'Partly estimated']);
    const month = computeReturns({ incomeCents: 1, expensesCents: 0, periodMonths: 1, ...price });
    expect(rateNote(month)).toBe('Per year');
    expect(rateNote(portfolioReturns([estimate, month]))).toBe('Per year, partly estimated');
    expect(portfolioReturns([estimate, unknown]).estimated).toBe('all');
    expect(portfolioReturns([old, unknown]).estimated).toBe('none');

    const worth = { standing: standingOf(null, 0) };
    const csv = buildReturnsCsv(
      [
        { propertyName: 'New', metrics: estimate, worth },
        { propertyName: 'Old', metrics: old, worth },
      ],
      { propertyName: 'Portfolio', metrics: some, worth },
      '12M',
    );
    const estimated = csv
      .trim()
      .split('\n')
      .map((line) => line.split(',').at(-5));
    expect(estimated).toEqual([
      'Rates estimated (less than a year of records)',
      ...['Yes', 'No', 'Partly'],
    ]);
    expect(csv).toContain('8.0%');
    expect(csv).not.toContain('≈');
  });
});
