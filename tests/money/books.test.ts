import { describe, expect, it } from 'vitest';
import {
  barsOf,
  kindsIn,
  monthIn,
  monthsOf,
  returnsOf,
  spanFrom,
  stepFrom,
  sumsOf,
  yearAround,
  type Books,
  type Money,
} from '@/lib/money/books';
import { percent, returnSpan, signed, spanBrief, spanName, taken } from '@/lib/money/look';
import { computeReturns } from '@/lib/returns/core';
import { cedar, money } from './sample';

const books = money();
const [elm, maple] = books.books;
/** It has a laundry room, and lets a parking space since December. */
const court: Books = {
  ...maple,
  otherIncome: {
    LAUNDRY: { '2026-11': 20_000, '2026-12': 24_000 },
    PARKING: { '2026-12': 90_000 },
  },
};

describe('the time that is shown', () => {
  it('is this month unless the address asks for one with records', () => {
    expect(spanFrom('', books)).toBe('2026-12');
    expect(spanFrom('2026-03', books)).toBe('2026-03');
    expect(spanFrom('2025', books)).toBe('2025');
    // A cost is dated ahead.
    expect(spanFrom('2027-01', books)).toBe('2027-01');
    for (const wrong of [
      '2025-10',
      '2027-02',
      '2024',
      '2028',
      '2026-13',
      '2026-1',
      'x',
      '2026-12-01',
    ])
      expect(spanFrom(wrong, books)).toBe('2026-12');
  });

  it('moves by a month or a year, as far as there are records', () => {
    expect(stepFrom('2026-12', 1, books)).toBe('2027-01');
    expect(stepFrom('2027-01', 1, books)).toBeNull();
    expect(stepFrom('2026-01', -1, books)).toBe('2025-12');
    expect(stepFrom('2025-11', -1, books)).toBeNull();
    expect(stepFrom('2026', -1, books)).toBe('2025');
    expect(stepFrom('2025', -1, books)).toBeNull();
    expect(stepFrom('2027', 1, books)).toBeNull();
  });

  it('is this month again after this year, and the last month of another one', () => {
    expect(monthIn('2026', books)).toBe('2026-12');
    expect(monthIn('2025', books)).toBe('2025-12');
    expect(monthIn('2027', books)).toBe('2027-01');
    const late: Money = { ...books, month: '2026-03', first: '2025-02', last: '2026-03' };
    expect(monthIn('2026', late)).toBe('2026-03');
  });

  it('stands among twelve months', () => {
    const ends = (span: string) => {
      const months = yearAround(span, books);
      expect(months).toHaveLength(12);
      return [months[0], months[11]];
    };
    expect(ends('2026-12')).toEqual(['2026-01', '2026-12']);
    expect(ends('2026-01')).toEqual(['2026-01', '2026-12']);
    expect(ends('2025-12')).toEqual(['2025-01', '2025-12']);
    // One that is ahead has the twelve that it ends.
    expect(ends('2027-01')).toEqual(['2027-01', '2027-12']);
    expect(ends('2025')).toEqual(['2025-01', '2025-12']);
    const spring: Money = { ...books, month: '2026-03' };
    expect([...yearAround('2026-02', spring)].slice(-1)).toEqual(['2026-03']);
    expect(yearAround('2025-03', spring)[11]).toBe('2025-03');
  });

  it('has a name', () => {
    expect([spanName('2026-12'), spanName('2026')]).toEqual(['December 2026', '2026']);
    expect([spanBrief('2026-05'), spanBrief('2026')]).toEqual(['May 2026', '2026']);
  });
});

describe('what is left', () => {
  it('is the rent without costs and loans', () => {
    expect(sumsOf([elm], ['2026-12'])).toEqual({
      rent: 180_000,
      other: 0,
      costs: 105_000,
      loans: 100_000,
      left: -25_000,
    });
    expect(sumsOf(books.books, ['2026-12'])).toEqual({
      rent: 2_380_000,
      other: 0,
      costs: 345_000,
      loans: 100_000,
      left: 1_935_000,
    });
    expect(sumsOf(books.books, monthsOf('2026'))).toMatchObject({
      rent: 4_560_000,
      loans: 200_000,
    });
    const none = { rent: 0, other: 0, costs: 0, loans: 0, left: 0 };
    expect(sumsOf([maple], ['2020-01'])).toEqual(none);
  });

  it('has what came in besides the rent', () => {
    expect(sumsOf([court], ['2026-12'])).toEqual({
      rent: 2_200_000,
      other: 114_000,
      costs: 240_000,
      loans: 0,
      left: 2_074_000,
    });
    expect(sumsOf([elm, court], monthsOf('2026'))).toMatchObject({ other: 134_000 });
  });

  it('is told by what it was spent on, the most first', () => {
    const costs = books.books.map((book) => book.costs);
    expect(kindsIn(costs, ['2026-12'])).toEqual([
      { kind: 'REPAIRS', cents: 165_000 },
      { kind: 'INSURANCE', cents: 150_000 },
      { kind: 'TAXES', cents: 30_000 },
    ]);
    expect(kindsIn([maple.costs], ['2026-10'])).toEqual([]);
    expect(kindsIn([elm.otherIncome, court.otherIncome], monthsOf('2026'))).toEqual([
      { kind: 'PARKING', cents: 90_000 },
      { kind: 'LAUNDRY', cents: 44_000 },
    ]);
  });

  it('is written in whole dollars with a minus sign', () => {
    expect([signed(1_935_000), signed(-25_000), signed(0)]).toEqual(['$19,350', '−$250', '$0']);
    expect([taken(105_000), taken(0)]).toEqual(['−$1,050', '$0']);
    const all = (estimated: 'none' | 'some' | 'all') =>
      [0.0525, -0.028, null].map((rate) => percent(rate, { estimated }));
    expect(all('none')).toEqual(['5.3%', '−2.8%', '—']);
    expect(all('some')).toEqual(['≈5.3%', '≈−2.8%', '—']);
    expect(all('all')).toEqual(all('some'));
  });
});

describe('the return', () => {
  it('is that of the twelve months until the end of what is shown', () => {
    const inputs = { ...elm.purchase, periodMonths: 12 };
    const december = computeReturns({
      ...inputs,
      incomeCents: 360_000,
      expensesCents: 105_000,
      debtServiceCents: 200_000,
    });
    expect(returnsOf([elm], '2026-12', books)).toEqual(december);
    expect(returnsOf([elm], '2026', books)).toEqual(december);
    // Not beyond this month.
    expect(returnsOf([elm], '2027-01', books)).toEqual(december);
    expect(returnsOf([elm], '2026-10', books)).toEqual(
      computeReturns({
        ...inputs,
        incomeCents: 170_000,
        expensesCents: 20_000,
        debtServiceCents: 100_000,
      }),
    );
  });

  it('is estimated for twelve months where there are fewer until now', () => {
    for (const span of ['2026-12', '2026']) {
      const now = returnsOf([cedar], span, books);
      expect(now).toMatchObject({ estimated: 'all', rateMonths: 12 });
      // The rent of today for a year, one bill for insurance, and every payment on the loan.
      expect(now.capRate).toBeCloseTo((200_000 * 12 - 40_000) / 30_000_000, 8);
      expect(now.cashOnCash).toBeCloseTo((110_000 * 12 - 40_000) / 9_000_000, 8);
    }
    expect(returnsOf([elm], '2026-12', books).estimated).toBe('none');
    expect(returnsOf([elm, cedar], '2026-12', books).estimated).toBe('some');
  });

  it('counts from the first rent or cost, not from the deposit or the loan', () => {
    const november = returnsOf([cedar], '2026-11', books);
    expect(november).toMatchObject({ estimated: 'none', rateMonths: 1 });
    expect(november.capRate).toBeCloseTo((200_000 * 12) / 30_000_000, 8);
    expect(november.cashOnCash).toBeCloseTo((110_000 * 12) / 9_000_000, 8);
    // Nothing is known of October.
    expect(returnsOf([cedar], '2026-10', books)).toMatchObject({ capRate: null, cashOnCash: null });
    expect(returnsOf([elm], '2025', books)).toMatchObject({ rateMonths: 2 });
  });

  it('counts what came in besides the rent, and from the first of it on', () => {
    const rates = (over: Partial<Books>, span: string) => {
      const { capRate, rateMonths } = returnsOf([{ ...cedar, ...over }], span, books);
      return { rateMonths, year: Math.round(capRate! * 30_000_000) };
    };
    const storage = { STORAGE: { '2026-11': 5_000 } };
    expect(rates({ otherIncome: storage }, '2026-11')).toEqual({
      rateMonths: 1,
      year: 205_000 * 12,
    });
    const before = { STORAGE: { '2026-10': 5_000 } };
    expect(rates({ otherIncome: before }, '2026-11')).toEqual({ rateMonths: 2, year: 205_000 * 6 });
    // An entry of nothing begins nothing.
    const none = { STORAGE: { '2026-10': 0 } };
    expect(rates({ otherIncome: none }, '2026-11')).toEqual({ rateMonths: 1, year: 200_000 * 12 });
  });

  it('says which months it is made of', () => {
    const says = (book: typeof elm, span: string) =>
      returnSpan(returnsOf([book], span, books), span, books);
    expect(says(elm, '2026-12')).toBe('Last 12 months');
    expect(says(elm, '2026')).toBe('Last 12 months');
    expect(says(elm, '2027-01')).toBe('Last 12 months');
    expect(says(elm, '2026-11')).toBe('12 months to Nov 2026');
    expect(says(elm, '2026-01')).toBe('3 months to Jan 2026');
    expect(says(elm, '2025')).toBe('2 months to Dec 2025');
    expect(says(elm, '2025-11')).toBe('Nov 2025');
    expect(says(cedar, '2026')).toBe('12 months, estimated');
    expect(says(cedar, '2026-11')).toBe('Nov 2026');
    const both = returnsOf([elm, cedar], '2026', books);
    expect(returnSpan(both, '2026', books)).toBe('Partly estimated');
    const later = { month: '2027-03' };
    const of = (rateMonths: number) => ({ capRate: 0, rateMonths, estimated: 'none' }) as const;
    expect(returnSpan(of(12), '2026', later)).toBe('2026');
    expect(returnSpan(of(1), '2027', later)).toBe('Mar 2027');
  });

  it('of all homes leaves out those nobody has given a price', () => {
    expect(returnsOf([maple], '2026-12', books).capRate).toBeNull();
    expect(returnsOf(books.books, '2026-12', books).capRate).toBe(
      returnsOf([elm], '2026-12', books).capRate,
    );
    expect(returnsOf([], '2026-12', books).capRate).toBeNull();
  });
});

describe('the bars', () => {
  it('take costs and loans from the end of the rent', () => {
    expect(barsOf({ rent: 1000, other: 0, costs: 300, loans: 200, left: 500 })).toEqual({
      rent: { from: 0, width: 100 },
      other: { from: 100, width: 0 },
      costs: { from: 70, width: 30 },
      loans: { from: 50, width: 20 },
      left: { from: 0, width: 50 },
    });
  });

  it('begin with the rent, and what else came in stands after it', () => {
    expect(barsOf({ rent: 750, other: 250, costs: 300, loans: 200, left: 500 })).toEqual({
      rent: { from: 0, width: 75 },
      other: { from: 75, width: 25 },
      costs: { from: 70, width: 30 },
      loans: { from: 50, width: 20 },
      left: { from: 0, width: 50 },
    });
    expect(barsOf({ rent: 600, other: 200, costs: 600, loans: 400, left: -200 })).toMatchObject({
      rent: { from: 20, width: 60 },
      other: { from: 80, width: 20 },
      left: { from: 0, width: 20 },
    });
  });

  it('show what is missing before the rent begins', () => {
    expect(barsOf({ rent: 800, other: 0, costs: 600, loans: 400, left: -200 })).toEqual({
      rent: { from: 20, width: 80 },
      other: { from: 100, width: 0 },
      costs: { from: 40, width: 60 },
      loans: { from: 0, width: 40 },
      left: { from: 0, width: 20 },
    });
  });

  it('stay within their room when there was no rent, or nothing at all', () => {
    expect(barsOf({ rent: 0, other: 0, costs: 300, loans: 100, left: -400 })).toEqual({
      rent: { from: 100, width: 0 },
      other: { from: 100, width: 0 },
      costs: { from: 25, width: 75 },
      loans: { from: 0, width: 25 },
      left: { from: 0, width: 100 },
    });
    expect(Object.values(barsOf({ rent: 0, other: 0, costs: 0, loans: 0, left: 0 }))).toEqual(
      Array(5).fill({ from: 0, width: 0 }),
    );
  });
});
