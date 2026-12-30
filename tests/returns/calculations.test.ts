import { describe, expect, it } from 'vitest';
import {
  assumedAppreciationCents,
  buildReturnsCsv,
  cashInvestedCents,
  computeCapRate,
  computeCashFlow,
  computeCashOnCash,
  computeNoi,
  computeReturns,
  computeRoi,
  computeYield,
  formatPercent,
  monthsIn,
  periodKeyFrom,
  portfolioReturns,
  recordedIn,
  resolvePeriod,
} from '../../src/lib/returns';
import { standingOf } from '../../src/lib/worth/core';

const d = (value: string) => new Date(`${value}T00:00:00.000Z`);

describe('NOI and cash flow', () => {
  it('subtracts operating expenses from income', () => {
    expect(computeNoi(81400000, 31230000)).toBe(50170000);
    expect(computeNoi(0, 0)).toBe(0);
  });

  it('goes negative when expenses exceed income', () => {
    expect(computeNoi(100000, 250000)).toBe(-150000);
  });

  it('subtracts debt service for cash flow, including negative results', () => {
    expect(computeCashFlow(50170000, 15600000)).toBe(34570000);
    expect(computeCashFlow(100000, 250000)).toBe(-150000);
    expect(computeCashFlow(100000, 0)).toBe(100000);
  });

  it('rejects fractional cents', () => {
    expect(() => computeNoi(1.5, 0)).toThrow('whole number of cents');
  });
});

describe('cap rate', () => {
  it('divides NOI by the property value', () => {
    expect(computeCapRate(50170000, 946000000)).toBeCloseTo(0.05303, 4);
  });

  it('is null for a zero or missing price instead of dividing by zero', () => {
    expect(computeCapRate(100000, 0)).toBeNull();
    expect(computeCapRate(100000, null)).toBeNull();
    expect(computeCapRate(100000, undefined)).toBeNull();
    expect(computeCapRate(100000, -5)).toBeNull();
  });

  it('keeps the sign of a negative NOI', () => {
    expect(computeCapRate(-100000, 2000000)).toBeCloseTo(-0.05);
  });
});

describe('cash invested and cash-on-cash', () => {
  it('uses the down payment, or what the loan left to pay', () => {
    const price = { purchasePriceCents: 1000000 };
    expect(cashInvestedCents({ ...price, downPaymentCents: 200000 })).toBe(200000);
    expect(cashInvestedCents({ ...price, downPaymentCents: null, loanAmountCents: 750000 })).toBe(250000);
    // Nothing of their own went in, so there is nothing to measure against.
    expect(cashInvestedCents({ ...price, downPaymentCents: 0, loanAmountCents: 1000000 })).toBeNull();
  });

  it('falls back to the full price with no financing', () => {
    expect(cashInvestedCents({ purchasePriceCents: 1000000, downPaymentCents: null })).toBe(1000000);
    expect(cashInvestedCents({ purchasePriceCents: 1000000, loanAmountCents: 0, mortgaged: true })).toBe(1000000);
    expect(cashInvestedCents({})).toBeNull();
  });

  it('is unknown for a mortgage of unknown size', () => {
    expect(cashInvestedCents({ purchasePriceCents: 1000000, mortgaged: true })).toBeNull();
    expect(cashInvestedCents({ purchasePriceCents: 1000000, downPaymentCents: 200000, mortgaged: true })).toBe(200000);
  });

  it('divides cash flow by cash invested and handles negatives', () => {
    expect(computeCashOnCash(34570000, 336000000)).toBeCloseTo(0.10289, 4);
    expect(computeCashOnCash(-50000, 200000)).toBeCloseTo(-0.25);
    expect(computeCashOnCash(50000, 0)).toBeNull();
    expect(computeCashOnCash(50000, null)).toBeNull();
  });
});

describe('ROI and yield', () => {
  it('adds appreciation to cash flow over cash invested', () => {
    expect(computeRoi(100000, 30000, 200000)).toBeCloseTo(0.65);
    expect(computeRoi(100000, 0, null)).toBeNull();
  });

  it('assumes 3% annual appreciation prorated by period', () => {
    expect(assumedAppreciationCents(100000000, 12)).toBe(3000000);
    expect(assumedAppreciationCents(100000000, 6)).toBe(1500000);
    expect(assumedAppreciationCents(0, 12)).toBe(0);
    expect(assumedAppreciationCents(null, 12)).toBe(0);
  });

  it('divides scheduled rent by value for gross yield', () => {
    expect(computeYield(9000000, 100000000)).toBeCloseTo(0.09);
    expect(computeYield(null, 100000000)).toBeNull();
    expect(computeYield(9000000, 0)).toBeNull();
  });
});

describe('computeReturns', () => {
  it('returns every metric for a financed property', () => {
    const metrics = computeReturns({
      incomeCents: 81400000,
      expensesCents: 31230000,
      debtServiceCents: 15600000,
      purchasePriceCents: 946000000,
      downPaymentCents: 336000000,
      scheduledRentCents: 86280000,
      periodMonths: 12,
    });
    expect(metrics.noiCents).toBe(50170000);
    expect(metrics.cashFlowCents).toBe(34570000);
    expect(metrics.capRate).toBeCloseTo(0.05303, 4);
    expect(metrics.cashOnCash).toBeCloseTo(0.10289, 4);
    expect(metrics.roi).toBeCloseTo((34570000 + 28380000) / 336000000, 6);
    expect(metrics.yieldRate).toBeCloseTo(86280000 / 946000000, 6);
    expect(metrics.expenseRatio).toBeCloseTo(31230000 / 81400000, 6);
  });

  it('gives yearly rates for any range, so a month and five years can be compared', () => {
    const over = (periodMonths: number) =>
      computeReturns({
        incomeCents: 185000 * periodMonths,
        expensesCents: 65000 * periodMonths,
        debtServiceCents: 40000 * periodMonths,
        purchasePriceCents: 25000000,
        downPaymentCents: 5000000,
        scheduledRentCents: 185000 * periodMonths,
        periodMonths,
      });
    for (const months of [1, 12, 60]) {
      const metrics = over(months);
      expect(metrics.noiCents).toBe(120000 * months);
      expect(metrics.capRate).toBeCloseTo(0.0576, 6);
      expect(metrics.cashOnCash).toBeCloseTo(0.192, 6);
      expect(metrics.roi).toBeCloseTo(0.342, 6);
      expect(metrics.yieldRate).toBeCloseTo(0.0888, 6);
      expect(metrics.expenseRatio).toBeCloseTo(65 / 185, 6);
    }
  });

  it('leaves the months before the first record out of the yearly rates', () => {
    const months = monthsIn(resolvePeriod('12M', d('2026-10-14')));
    const loans = Object.fromEntries(months.map((month) => [month, 40000]));
    const over = (first?: string) => {
      const count = first ? months.length - months.indexOf(first) : 0;
      return computeReturns({
        incomeCents: 185000 * count,
        expensesCents: 65000 * count,
        purchasePriceCents: 25000000,
        downPaymentCents: 5000000,
        scheduledRentCents: 185000 * 12,
        ...recordedIn(months, first, loans),
      });
    };
    for (const [first, count] of [['2025-11', 12], ['2026-08', 3], ['2026-10', 1]] as const) {
      const metrics = over(first);
      expect(metrics.rateMonths).toBe(count);
      expect(metrics.capRate).toBeCloseTo(0.0576, 6);
      expect(metrics.cashOnCash).toBeCloseTo(0.192, 6);
      expect(metrics.roi).toBeCloseTo(0.342, 6);
      // The rent of a year, whatever there are records for.
      expect(metrics.yieldRate).toBeCloseTo(0.0888, 6);
      // What was paid stays paid.
      expect(metrics.debtServiceCents).toBe(480000);
      expect(metrics.cashFlowCents).toBe(120000 * count - 480000);
    }
    const nothing = over();
    expect(nothing).toMatchObject({ rateMonths: 0, capRate: null, cashOnCash: null, roi: null });
    expect(nothing.yieldRate).toBeCloseTo(0.0888, 6);
    expect(nothing.cashFlowCents).toBe(-480000);
  });

  it('counts every month from the first record on, and all of them when it is older', () => {
    const months = ['2026-08', '2026-09', '2026-10'];
    const loans = { '2026-07': 1, '2026-08': 20, '2026-10': 300 };
    const all = { periodMonths: 3, debtServiceCents: 320 };
    expect(recordedIn(months, '2020-01', loans)).toEqual({ ...all, recorded: { months: 3, debtServiceCents: 320 } });
    expect(recordedIn(months, '2026-09', loans)).toEqual({ ...all, recorded: { months: 2, debtServiceCents: 300 } });
    expect(recordedIn(months, '2026-11', loans)).toEqual({ ...all, recorded: { months: 0, debtServiceCents: 0 } });
    expect(recordedIn(months, undefined).recorded.months).toBe(0);
  });

  it('gives a portfolio the rates of the properties that have any', () => {
    const months = monthsIn(resolvePeriod('12M', d('2026-10-14')));
    const one = (incomeCents: number, purchasePriceCents: number | null, first?: string) =>
      computeReturns({ incomeCents, expensesCents: 0, purchasePriceCents, ...recordedIn(months, first) });
    const old = one(1200000, 20000000, '2020-01');
    const recent = one(300000, 20000000, '2026-09');
    // 6% and 9%, each on the same price.
    expect(portfolioReturns([old, recent]).capRate).toBeCloseTo(0.075, 6);
    expect(portfolioReturns([old, recent]).rateMonths).toBe(12);
    // Neither one without records nor one without a price changes them.
    const others = [one(0, 90000000), one(5000000, null, '2020-01')];
    expect(portfolioReturns([recent, ...others])).toMatchObject({ capRate: recent.capRate, rateMonths: 2 });
    expect(portfolioReturns(others)).toMatchObject({ capRate: null, cashOnCash: null, rateMonths: 0 });
  });

  it('goes by what a property is worth, and by what it gained', () => {
    const bought = {
      incomeCents: 3000000,
      expensesCents: 600000,
      purchasePriceCents: 30000000,
      downPaymentCents: 6000000,
      scheduledRentCents: 3200000,
    };
    const paid = computeReturns(bought);
    expect(paid).toMatchObject({ valueCents: 30000000, assumed: 'all', appreciationCents: 900000 });
    const worth = computeReturns({ ...bought, valueCents: 40000000 });
    expect(worth.valueCents).toBe(40000000);
    expect(worth.capRate).toBeCloseTo(0.06, 8);
    expect(worth.yieldRate).toBeCloseTo(0.08, 8);
    // What went in stays what it was.
    expect(worth.cashOnCash).toBe(paid.cashOnCash);
    // 3% of what it is worth, as long as nobody knows better.
    expect(worth).toMatchObject({ assumed: 'all', appreciationCents: 1200000 });
    const gained = computeReturns({ ...bought, valueCents: 40000000, yearlyGainCents: 2500000 });
    expect(gained).toMatchObject({ assumed: 'none', appreciationCents: 2500000 });
    expect(gained.roi).toBeCloseTo((2400000 + 2500000) / 6000000, 8);
    // For half a year it is half of that, and the rate stays one of a year.
    const half = computeReturns({
      ...bought,
      incomeCents: 1500000,
      expensesCents: 300000,
      periodMonths: 6,
      yearlyGainCents: 2500000,
    });
    expect(half.appreciationCents).toBe(1250000);
    expect(half.roi).toBeCloseTo(gained.roi!, 8);
    // It can have lost some.
    expect(computeReturns({ ...bought, yearlyGainCents: -3000000 }).roi).toBeCloseTo(-0.1, 8);
    // Without anything that went in there is no return that it could be a part of.
    const unknown = { purchasePriceCents: null, downPaymentCents: null };
    expect(computeReturns({ ...bought, ...unknown })).toMatchObject({
      ...{ valueCents: null, roi: null, assumed: 'none' },
    });
  });

  it('adds up a portfolio by what its properties are worth', () => {
    const one = (valueCents: number, yearlyGainCents: number | null) =>
      computeReturns({
        ...{ incomeCents: 2000000, expensesCents: 0 },
        ...{ purchasePriceCents: 10000000, valueCents, yearlyGainCents },
      });
    const known = one(20000000, 1000000);
    const assumed = one(60000000, null);
    expect(known.capRate).toBeCloseTo(0.1, 8);
    expect(assumed.capRate).toBeCloseTo(2000000 / 60000000, 8);
    const both = portfolioReturns([known, assumed]);
    expect(both.valueCents).toBe(80000000);
    expect(both.capRate).toBeCloseTo(4000000 / 80000000, 8);
    expect(both).toMatchObject({ assumed: 'some', appreciationCents: 1000000 + 1800000 });
    expect(portfolioReturns([known, known]).assumed).toBe('none');
    expect(portfolioReturns([assumed, assumed]).assumed).toBe('all');
    // One without any return says nothing about it.
    const nothing = computeReturns({ incomeCents: 0, expensesCents: 0 });
    expect(portfolioReturns([assumed, nothing]).assumed).toBe('all');
    expect(portfolioReturns([nothing]).assumed).toBe('none');
  });

  it('handles a property with no price and no financing', () => {
    const metrics = computeReturns({ incomeCents: 100000, expensesCents: 40000 });
    expect(metrics.noiCents).toBe(60000);
    expect(metrics.cashFlowCents).toBe(60000);
    expect(metrics.capRate).toBeNull();
    expect(metrics.cashOnCash).toBeNull();
    expect(metrics.roi).toBeNull();
    expect(metrics.yieldRate).toBeNull();
    expect(metrics.cashInvestedCents).toBeNull();
  });

  it('handles negative cash flow without hiding it', () => {
    const metrics = computeReturns({
      incomeCents: 100000,
      expensesCents: 90000,
      debtServiceCents: 50000,
      purchasePriceCents: 1000000,
      downPaymentCents: 200000,
      yearlyGainCents: 0,
    });
    expect(metrics.cashFlowCents).toBe(-40000);
    expect(metrics.cashOnCash).toBeCloseTo(-0.2);
    expect(metrics.roi).toBeCloseTo(-0.2);
  });

  it('formats ratios as percents and null as an em dash', () => {
    expect(formatPercent(0.053)).toBe('5.3%');
    expect(formatPercent(null)).toBe('—');
    expect(formatPercent(-0.2)).toBe('-20.0%');
    expect(formatPercent(-0.0002)).toBe('0.0%');
  });
});

describe('periods', () => {
  it('defaults unknown keys to 12M', () => {
    expect(periodKeyFrom('YTD')).toBe('YTD');
    expect(periodKeyFrom('bogus')).toBe('12M');
    expect(periodKeyFrom(undefined)).toBe('12M');
  });

  it('resolves trailing twelve months ending after the current month', () => {
    const period = resolvePeriod('12M', d('2026-10-14'));
    expect(period.start.toISOString()).toBe('2025-11-01T00:00:00.000Z');
    expect(period.end.toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(period.months).toBe(12);
    expect(period.label).toBe('Nov 2025 – Oct 2026');
  });

  it('resolves MTD, QTD and YTD windows', () => {
    expect(resolvePeriod('MTD', d('2026-10-14')).months).toBe(1);
    expect(resolvePeriod('QTD', d('2026-10-14')).start.toISOString()).toBe('2026-10-01T00:00:00.000Z');
    const ytd = resolvePeriod('YTD', d('2026-10-14'));
    expect(ytd.start.toISOString()).toBe('2026-01-01T00:00:00.000Z');
    expect(ytd.months).toBe(10);
  });
});

describe('CSV export', () => {
  it('writes a header, property rows and a portfolio row', () => {
    const bought = {
      incomeCents: 100000,
      expensesCents: 40000,
      purchasePriceCents: 1000000,
      downPaymentCents: 200000,
      scheduledRentCents: 120000,
    };
    const metrics = computeReturns({ ...bought, yearlyGainCents: 0 });
    const assumed = computeReturns(bought);
    const worth = { standing: standingOf(1250000, 780050) };
    const csv = buildReturnsCsv(
      [
        { propertyName: 'Maple Court', metrics, worth },
        // Nobody knows what is owed on it.
        {
          ...{ propertyName: 'Elm Street', metrics: assumed },
          worth: { standing: standingOf(null, null) },
        },
      ],
      { propertyName: 'Portfolio', metrics: portfolioReturns([metrics, assumed]), worth },
      '12M · Nov 2025 – Oct 2026',
    );
    const lines = csv.trim().split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain('Cap rate (per year)');
    expect(lines[1]).toContain('Maple Court');
    expect(lines[1]).toContain('1000.00');
    expect(lines[3]).toContain('Portfolio');
    const ends = lines.map((line) => line.split(',').slice(-4));
    expect(ends[0]).toEqual([
      'Appreciation assumed (3% per year)',
      'Property value',
      'Owed on loans',
      'Equity',
    ]);
    expect(ends[1]).toEqual(['No', '12500.00', '7800.50', '4699.50']);
    expect(ends[2]).toEqual(['Yes', '', '', '']);
    expect(ends[3]).toEqual(['Partly', '12500.00', '7800.50', '4699.50']);
  });

  it('quotes names containing commas', () => {
    const metrics = computeReturns({ incomeCents: 0, expensesCents: 0 });
    const worth = { standing: standingOf(null, 0) };
    const csv = buildReturnsCsv([{ propertyName: 'Elm, Street', metrics, worth }], null, '12M');
    expect(csv).toContain('"Elm, Street"');
  });
});
