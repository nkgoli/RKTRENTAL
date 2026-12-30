import { describe, expect, it } from 'vitest';
import { computeScopedReturns } from '@/lib/metrics/scoped';
import { monthsIn, resolvePeriod } from '@/lib/returns/period';
import { twelveFrom } from '@/lib/returns/year';

const period = resolvePeriod('12M', new Date('2026-10-15T00:00:00.000Z'));
const base = {
  property: {
    purchasePriceCents: 30_000_000,
    downPaymentCents: 6_000_000,
    loans: Object.fromEntries(monthsIn(period).map((month) => [month, 75_000])),
    first: '2024-03',
  },
  units: [
    { id: 'unit-a', number: 'A', status: 'OCCUPIED', monthlyRentCents: 200_000, listedRentCents: 220_000 },
    { id: 'unit-b', number: 'B', status: 'VACANT', monthlyRentCents: 100_000, listedRentCents: 110_000 },
  ],
  payments: [
    { unitId: 'unit-a', amountCents: 1_200_000, paidAt: new Date('2026-05-10T00:00:00.000Z') },
    { unitId: 'unit-b', amountCents: 600_000, paidAt: new Date('2026-06-10T00:00:00.000Z') },
  ],
  expenses: [
    { category: 'TAX', label: 'Property taxes', amountCents: 300_000, occurredOn: new Date('2026-06-01T00:00:00.000Z') },
    { category: 'REPAIRS', label: 'Repairs', amountCents: 60_000, occurredOn: new Date('2026-07-01T00:00:00.000Z') },
  ],
  period,
};

describe('computeScopedReturns', () => {
  it('filters unit income and monthly rows and allocates property costs by rent share', () => {
    const unit = computeScopedReturns({ ...base, unitId: 'unit-a' });

    expect(unit.unitId).toBe('unit-a');
    expect(unit.collectedCents).toBe(1_200_000);
    expect(unit.dueCents).toBe(2_400_000);
    expect(unit.metrics.expensesCents).toBe(240_000);
    expect(unit.metrics.debtServiceCents).toBe(600_000);
    expect(unit.metrics.cashInvestedCents).toBe(4_000_000);
    expect(unit.monthly.find((row) => row.month === '2026-06')?.incomeCents).toBe(0);
    expect(unit.monthly.find((row) => row.month === '2026-06')?.expensesCents).toBe(200_000);
    expect(unit.occupancy).toBe(100);
  });

  it('keeps the property totals intact and rolls up scoped income and expenses', () => {
    const property = computeScopedReturns(base);
    const unitA = computeScopedReturns({ ...base, unitId: 'unit-a' });
    const unitB = computeScopedReturns({ ...base, unitId: 'unit-b' });

    expect(property.collectedCents).toBe(1_800_000);
    expect(property.metrics.expensesCents).toBe(360_000);
    expect(unitA.metrics.expensesCents + unitB.metrics.expensesCents).toBe(360_000);
    expect(property.occupancy).toBe(50);
  });

  it('gives each home its part of what the property is worth, and of what it gained', () => {
    const property = { ...base.property, valueCents: 36_000_000, yearlyGainCents: 1_500_000 };
    const of = (unitId?: string) => computeScopedReturns({ ...base, property, unitId }).metrics;
    expect(of()).toMatchObject({ valueCents: 36_000_000, appreciationCents: 1_500_000 });
    // Two thirds of the rent are A's.
    expect(of('unit-a')).toMatchObject({ valueCents: 24_000_000, appreciationCents: 1_000_000 });
    expect(of('unit-b')).toMatchObject({ valueCents: 12_000_000, appreciationCents: 500_000 });
    expect(of('unit-a').capRate).toBeCloseTo((1_200_000 - 240_000) / 24_000_000, 8);
  });

  it('counts what was for one home there in full, and shares the rest', () => {
    const own = { ...base.expenses[1], unitId: 'unit-b', amountCents: 30_000 };
    const of = (unitId?: string) => {
      const input = { ...base, expenses: [...base.expenses, own], unitId };
      const { metrics, sharedCents, monthly } = computeScopedReturns(input);
      const july = monthly.find(({ month }) => month === '2026-07')!;
      return [metrics.expensesCents, sharedCents, july.expensesCents];
    };
    expect(of()).toEqual([390_000, 0, 90_000]);
    expect(of('unit-a')).toEqual([240_000, 240_000, 40_000]);
    expect(of('unit-b')).toEqual([150_000, 120_000, 50_000]);
  });

  it('does the same with what comes in besides the rent', () => {
    const income = (cents: number, unitId: string | null, category = 'LAUNDRY', month = 7) => ({
      ...{ unitId, category, label: category.toLowerCase(), amountCents: cents },
      receivedOn: new Date(Date.UTC(2026, month - 1, 8)),
    });
    const otherIncome = [
      ...[income(30_000, null), income(9_000, null, 'PARKING', 8), income(12_000, 'unit-b')],
      income(4_500, 'unit-b', 'FEES'),
    ];
    const of = (unitId?: string) => {
      const returns = computeScopedReturns({ ...base, otherIncome, unitId });
      const at = (key: string) => returns.monthly.find(({ month }) => month === key)!.incomeCents;
      return {
        ...{ all: returns.metrics.incomeCents, rent: returns.collectedCents },
        shared: returns.sharedIncomeCents,
        own: returns.otherIncome.map(({ category, amountCents }) => `${category} ${amountCents}`),
        months: [at('2026-07'), at('2026-08')],
        year: returns.yearly.reduce((sum, { incomeCents }) => sum + incomeCents, 0),
      };
    };
    expect(of()).toEqual({
      ...{ all: 1_855_500, rent: 1_800_000, shared: 0, year: 1_855_500 },
      ...{ own: ['LAUNDRY 42000', 'PARKING 9000', 'FEES 4500'], months: [46_500, 9_000] },
    });
    // Two thirds of the rent are A's, and so are two thirds of the laundry.
    expect(of('unit-a')).toEqual({
      ...{ all: 1_226_000, rent: 1_200_000, shared: 26_000, year: 1_226_000 },
      ...{ own: [], months: [20_000, 6_000] },
    });
    expect(of('unit-b')).toEqual({
      ...{ all: 629_500, rent: 600_000, shared: 13_000, year: 629_500 },
      ...{ own: ['LAUNDRY 12000', 'FEES 4500'], months: [26_500, 3_000] },
    });
  });

  it('adds the rent of archived homes only where it is asked for', () => {
    const units = base.units.map((unit) =>
      unit.id === 'unit-b' ? { ...unit, status: 'ARCHIVED' } : unit,
    );
    const got = (archived?: boolean) => {
      const { collectedCents, metrics, monthly, totalUnits } = computeScopedReturns({
        ...{ ...base, units, archived },
      });
      const june = monthly.find(({ month }) => month === '2026-06')!.incomeCents;
      return [collectedCents, metrics.incomeCents, june, totalUnits];
    };
    expect(got()).toEqual([1_200_000, 1_200_000, 0, 1]);
    expect(got(true)).toEqual([1_800_000, 1_800_000, 600_000, 1]);
  });

  it('counts the yearly rates from the first record of the property, for each home too', () => {
    // From May to October, half the year.
    const half = { ...base, property: { ...base.property, first: '2026-05' } };
    for (const unitId of [undefined, 'unit-a', 'unit-b']) {
      const { metrics: year } = computeScopedReturns({ ...base, unitId });
      const { metrics } = computeScopedReturns({ ...half, unitId });
      expect([year.rateMonths, metrics.rateMonths]).toEqual([12, 6]);
      expect(metrics.capRate).toBeCloseTo(year.capRate! * 2, 8);
      expect(metrics.yieldRate).toBe(year.yieldRate);
      expect(metrics.debtServiceCents).toBe(year.debtServiceCents);
      // Six payments on the loan, not twelve.
      const flow = metrics.noiCents - year.debtServiceCents / 2;
      expect(metrics.cashOnCash).toBeCloseTo((flow * 2) / metrics.cashInvestedCents!, 8);
    }
  });

  it('estimates the year of each home from its own rent and its share of the rest', () => {
    const each = (cents: number) =>
      Object.fromEntries(twelveFrom('2026-10').map((month) => [month, cents]));
    // A was let in September, and B is empty.
    const input = {
      ...base,
      property: {
        ...base.property,
        first: '2026-09',
        costs: { INSURANCE: { '2026-09': 90_000 }, TAXES: { '2027-02': 210_000 } },
        ahead: { month: '2026-10', rent: each(200_000), loans: each(75_000), costs: {} },
      },
      units: base.units.map((unit) => ({ ...unit, rentAhead: each(unit.id === 'unit-a' ? 200_000 : 0) })),
      payments: [{ unitId: 'unit-a', amountCents: 200_000, paidAt: new Date('2026-09-01T00:00:00.000Z') }],
      expenses: [],
    };
    const { metrics: all } = computeScopedReturns(input);
    expect(all).toMatchObject({ estimated: 'all', rateMonths: 12, expensesCents: 0 });
    expect(all.capRate).toBeCloseTo((2_400_000 - 300_000) / 30_000_000, 8);
    expect(all.cashOnCash).toBeCloseTo((2_100_000 - 900_000) / 6_000_000, 8);
    // Two thirds of the price, the costs and the loan are A's.
    const { metrics: a } = computeScopedReturns({ ...input, unitId: 'unit-a' });
    expect(a.capRate).toBeCloseTo((2_400_000 - 200_000) / 20_000_000, 8);
    expect(a.cashOnCash).toBeCloseTo((2_200_000 - 600_000) / 4_000_000, 8);
    const { metrics: b } = computeScopedReturns({ ...input, unitId: 'unit-b' });
    expect(b.capRate).toBeCloseTo(-100_000 / 10_000_000, 8);
    expect([a.estimated, b.estimated]).toEqual(['all', 'all']);
    // So is what a year is said to cost, where that is more than was recorded.
    const ahead = { ...input.property.ahead, costs: { INSURANCE: 390_000 } };
    const said = { ...input, property: { ...input.property, ahead } };
    const [whole, one, two] = [undefined, 'unit-a', 'unit-b'].map(
      (unitId) => computeScopedReturns({ ...said, unitId }).metrics.capRate,
    );
    expect(whole).toBeCloseTo((2_400_000 - 600_000) / 30_000_000, 8);
    expect(one).toBeCloseTo((2_400_000 - 400_000) / 20_000_000, 8);
    expect(two).toBeCloseTo(-200_000 / 10_000_000, 8);

    // The laundry comes back every month and is for both, and B's locker is for B alone.
    const back = (cents: number, kind: 'LAUNDRY' | 'STORAGE') => ({
      entered: { [kind]: { '2026-10': cents } },
      due: { [kind]: Object.fromEntries(Object.entries(each(cents)).slice(1)) },
    });
    const more = {
      ...input,
      property: {
        ...input.property,
        otherIncome: { LAUNDRY: { '2026-10': 30_000 } },
        ahead: { ...input.property.ahead, returningIncome: back(30_000, 'LAUNDRY') },
      },
      units: input.units.map((unit) => ({
        ...unit,
        ...(unit.id === 'unit-b' && {
          otherIncome: { STORAGE: { '2026-10': 6_000 } },
          returningIncome: back(6_000, 'STORAGE'),
        }),
      })),
    };
    const rates = [undefined, 'unit-a', 'unit-b'].map(
      (unitId) => computeScopedReturns({ ...more, unitId }).metrics.capRate,
    );
    // The year began in September, so it is eleven times until August.
    expect(rates).toEqual([
      expect.closeTo((2_100_000 + 11 * 36_000) / 30_000_000, 8),
      expect.closeTo((2_200_000 + 11 * 20_000) / 20_000_000, 8),
      expect.closeTo((-100_000 + 11 * 16_000) / 10_000_000, 8),
    ]);
    // What a year is said to bring in is shared as well.
    const promised = { ...input.property.ahead, otherIncome: 90_000 };
    const [together, first, second] = [undefined, 'unit-a', 'unit-b'].map(
      (unitId) =>
        computeScopedReturns({
          ...{ ...input, property: { ...input.property, ahead: promised }, unitId },
        }).metrics.capRate,
    );
    expect(together).toBeCloseTo((2_100_000 + 90_000) / 30_000_000, 8);
    expect(first).toBeCloseTo((2_200_000 + 60_000) / 20_000_000, 8);
    expect(second).toBeCloseTo((-100_000 + 30_000) / 10_000_000, 8);
  });

  it('rejects a unit outside the property and handles no-unit occupancy', () => {
    expect(() => computeScopedReturns({ ...base, unitId: 'other' })).toThrow(
      'Unit is not part of this property',
    );
    const empty = computeScopedReturns({ ...base, units: [], payments: [], expenses: [] });
    expect(empty.occupancy).toBe(0);
    expect(empty.totalUnits).toBe(0);
    expect(empty.monthly).toHaveLength(12);
  });
});
