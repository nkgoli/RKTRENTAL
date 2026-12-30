import { describe, expect, it } from 'vitest';
import type { Borrowed, LoanTerms } from '@/lib/mortgages/core';
import type { Purchase } from '@/lib/returns/core';
import {
  amountOn,
  historyOf,
  lastDayOf,
  owedFor,
  parseValueInput,
  standingAfter,
  standingOf,
  standingTogether,
  worthOn,
  worthOver,
  yearlyGain,
  type Worth,
} from '@/lib/worth/core';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
/** In whole thousands of dollars. */
const k = (thousands: number) => thousands * 100_000;
const worth = (values: Record<string, number>, purchase: Purchase = {}): Worth => ({
  values: Object.entries(values).map(([on, thousands]) => ({ on, cents: k(thousands) })),
  purchase,
});
const bought = (thousands: number, boughtOn: string | null = null): Purchase => ({
  purchasePriceCents: k(thousands),
  boughtOn,
});

describe('what a manager enters', () => {
  const parse = (fields: Record<string, string>) =>
    parseValueInput(
      new Map(Object.entries({ amount: '350,000', valuedOn: '2026-12-24', ...fields })),
      '2026-12-24',
    );

  it('is kept as entered', () => {
    expect(parse({ amount: ' $1,350,000.50 ', source: ' Appraisal ' })).toEqual({
      ok: true,
      data: { amountCents: 135_000_050, valuedOn: d('2026-12-24'), source: 'Appraisal' },
    });
    expect(parse({ source: ' ' })).toMatchObject({ ok: true, data: { source: null } });
  });

  it('names every problem at once', () => {
    expect(parse({ amount: '', valuedOn: '', source: 'x'.repeat(81) })).toEqual({
      ok: false,
      problems: {
        amount: 'Enter an amount, like 350,000.',
        valuedOn: 'Enter a date.',
        source: 'Use up to 80 characters.',
      },
    });
    for (const amount of ['0', '-5', 'a lot', '1.234'])
      expect(parse({ amount })).toEqual({
        ok: false,
        problems: { amount: 'Enter an amount, like 350,000.' },
      });
  });

  it('has a day that has come', () => {
    expect(parse({ valuedOn: '2026-12-25' })).toEqual({
      ok: false,
      problems: { valuedOn: 'This date is in the future.' },
    });
    expect(parse({ valuedOn: '2026-02-30' })).toMatchObject({ ok: false });
    // While a year is typed.
    expect(parse({ valuedOn: '0202-05-01' })).toEqual({
      ok: false,
      problems: { valuedOn: 'Check the year.' },
    });
    expect(parse({ valuedOn: '1998-05-01' })).toMatchObject({ ok: true });
  });
});

describe('what a property was worth', () => {
  it('begins with what was paid for it', () => {
    const history = (of: Worth) => historyOf(of).map(({ on, cents, value }) => [on, cents, !value]);
    expect(
      history(worth({ '2024-05-01': 320, '2026-01-10': 350 }, bought(300, '2022-03-14'))),
    ).toEqual([
      ['2022-03-14', k(300), true],
      ['2024-05-01', k(320), false],
      ['2026-01-10', k(350), false],
    ]);
    // An appraisal from before it was bought, and one of the same day, which is the later one.
    expect(
      history(worth({ '2022-01-05': 310, '2022-03-14': 305 }, bought(300, '2022-03-14'))),
    ).toEqual([
      ['2022-01-05', k(310), false],
      ['2022-03-14', k(300), true],
      ['2022-03-14', k(305), false],
    ]);
    // Nobody said when.
    expect(history(worth({ '1999-01-01': 90 }, bought(300)))).toEqual([
      [null, k(300), true],
      ['1999-01-01', k(90), false],
    ]);
    expect(history(worth({}, bought(300)))).toEqual([[null, k(300), true]]);
    expect(historyOf(worth({}))).toEqual([]);
    expect(historyOf(worth({}, { purchasePriceCents: 0, boughtOn: '2022-03-14' }))).toEqual([]);
  });

  it('is the last amount until a day', () => {
    const house = worth({ '2024-05-01': 320, '2026-01-10': 350 }, bought(300, '2022-03-14'));
    expect(worthOn(house)).toBe(k(350));
    expect(worthOn(house, '2026-01-10')).toBe(k(350));
    expect(worthOn(house, '2026-01-09')).toBe(k(320));
    expect(worthOn(house, '2023-12-31')).toBe(k(300));
    expect(amountOn(house, '2025-01-01')?.value).toBe(house.values[0]);
  });

  it('is what was paid before the first one, and else the first one all the same', () => {
    expect(worthOn(worth({ '2024-05-01': 320 }, bought(300)), '2023-01-01')).toBe(k(300));
    expect(worthOn(worth({ '2024-05-01': 320 }, bought(300, '2024-02-01')), '2023-01-01')).toBe(
      k(300),
    );
    // Somebody had valued it before they bought it, and that is what they paid all the same.
    expect(worthOn(worth({ '2022-01-05': 310 }, bought(300, '2022-03-14')), '2021-12-31')).toBe(
      k(300),
    );
    expect(worthOn(worth({ '2024-05-01': 320, '2025-05-01': 330 }), '2023-01-01')).toBe(k(320));
    expect(worthOn(worth({}))).toBeNull();
  });
});

describe('what it gained a year', () => {
  it('is what lies between the last two that tell', () => {
    const house = worth(
      { '2024-01-01': 330, '2025-01-01': 342, '2026-01-01': 360 },
      bought(300, '2021-01-01'),
    );
    expect(yearlyGain(house, '2025-01-01')).toBe(k(18));
    // The last one until the period begins, and the last one until it ends.
    expect(yearlyGain(house, '2024-01-01', '2024-12-31')).toBe(k(10));
    expect(yearlyGain(house, '2024-01-01')).toBe(k(15));
    // Before the first of them there is only the price.
    expect(yearlyGain(house, '2023-01-01', '2023-12-31')).toBeNull();
  });

  it('takes the first one there is when the period begins before all of them', () => {
    const house = worth({ '2024-07-01': 300, '2026-07-01': 330 });
    expect(yearlyGain(house, '2020-01-01')).toBe(k(15));
  });

  it('needs a year between them', () => {
    const close = worth({ '2025-07-01': 300, '2026-06-30': 330 });
    expect(yearlyGain(close, '2026-01-01')).toBeNull();
    expect(yearlyGain(worth({ '2025-07-01': 300, '2026-07-01': 330 }), '2026-01-01')).toBe(k(30));
    // Of three it takes the one that is far enough away.
    const three = worth({ '2024-07-01': 280, '2026-01-01': 300, '2026-07-01': 330 });
    expect(yearlyGain(three, '2026-02-01')).toBe(k(25));
  });

  it('counts the days of a month', () => {
    const house = worth({ '2024-01-01': 300, '2025-07-16': 337 });
    // 18 months and 15 days of 31.
    expect(yearlyGain(house, '2024-01-01')).toBe(Math.round((k(37) * 12) / (18 + 15 / 31)));
  });

  it('can be a loss, and is unknown without two days', () => {
    expect(yearlyGain(worth({ '2024-01-01': 300, '2026-01-01': 280 }), '2025-01-01')).toBe(k(-10));
    expect(yearlyGain(worth({ '2026-01-01': 280 }, bought(300)), '2025-01-01')).toBeNull();
    expect(yearlyGain(worth({ '2026-01-01': 280 }), '2025-01-01')).toBeNull();
    expect(yearlyGain(worth({}), '2025-01-01')).toBeNull();
  });
});

it('goes by the end of months that are over, and by now for those that aren’t', () => {
  const house = worth({ '2024-06-15': 300, '2025-06-30': 330, '2026-12-20': 390 });
  expect(worthOver(house, ['2025-05', '2025-06'], '2026-12')).toEqual({
    valueCents: k(330),
    yearlyGainCents: Math.round((k(30) * 12) / (12 + 15 / 31)),
  });
  expect(worthOver(house, ['2025-05'], '2026-12')).toEqual({
    valueCents: k(300),
    yearlyGainCents: null,
  });
  expect(worthOver(house, ['2026-01', '2026-12'], '2026-12').valueCents).toBe(k(390));
  // Months that are still to come are included.
  expect(worthOver(house, ['2026-12', '2027-01'], '2026-12').valueCents).toBe(k(390));
  // In Guam it is tomorrow already, and with it the next month.
  const guam = worth({ '2025-12-31': 380, '2027-01-01': 400 });
  expect(worthOver(guam, ['2026-01', '2026-12'], '2026-12')).toEqual({
    valueCents: k(400),
    yearlyGainCents: Math.round((k(20) * 12) / (13 - 30 / 31)),
  });
});

describe('what is owed on it', () => {
  it('is the sum of its loans', () => {
    expect(owedFor([k(200), 0, k(30)], bought(300))).toBe(k(230));
    expect(owedFor([k(200), null], bought(300))).toBeNull();
    expect(owedFor([0], { ...bought(300), loanAmountCents: k(240) })).toBe(0);
  });

  it('is what was borrowed to buy it as long as no loan was entered', () => {
    expect(owedFor([], { ...bought(300), loanAmountCents: k(240) })).toBe(k(240));
    expect(owedFor([], { ...bought(300), loanAmountCents: 0, downPaymentCents: k(60) })).toBe(0);
    expect(owedFor([], { ...bought(300), downPaymentCents: k(60) })).toBe(k(240));
    // More than the price went in.
    expect(owedFor([], { ...bought(300), downPaymentCents: k(310) })).toBe(0);
    expect(owedFor([], { downPaymentCents: k(60) })).toBe(0);
    expect(owedFor([], bought(300))).toBe(0);
    expect(owedFor([], {})).toBe(0);
  });
});

describe('how it stands', () => {
  it('leaves the equity open where one part isn’t known', () => {
    expect(standingOf(k(300), k(240)).equityCents).toBe(k(60));
    expect(standingOf(k(200), k(240)).equityCents).toBe(k(-40));
    expect(standingOf(k(300), null).equityCents).toBeNull();
    expect(standingOf(null, k(240)).equityCents).toBeNull();
  });

  it('is added up for several of them', () => {
    const [house, shop] = [standingOf(k(300), k(240)), standingOf(k(500), 0)];
    expect(standingTogether([house, shop])).toEqual({
      ...{ valueCents: k(800), owedCents: k(240), equityCents: k(560) },
      known: 2,
    });
    // One of which nothing is known changes nothing.
    expect(standingTogether([house, standingOf(null, 0)])).toEqual({
      ...{ valueCents: k(300), owedCents: k(240), equityCents: k(60) },
      known: 1,
    });
    // With a loan on it the equity would be too small, and with an unknown one too large.
    expect(standingTogether([house, standingOf(null, k(100))])).toEqual({
      ...{ valueCents: k(300), owedCents: k(340), equityCents: null },
      known: 1,
    });
    expect(standingTogether([house, standingOf(k(100), null)])).toEqual({
      ...{ valueCents: k(400), owedCents: null, equityCents: null },
      known: 2,
    });
    expect(standingTogether([standingOf(null, 0)])).toEqual({
      ...{ valueCents: null, owedCents: 0, equityCents: null },
      known: 0,
    });
  });

  it('is that of the last day of a period, or of today', () => {
    const loan: LoanTerms & Borrowed = {
      ...{ monthlyCents: 200_000, amountCents: k(100), rate: 0 },
      ...{ firstPaymentOn: d('2026-01-01'), lastPaymentOn: null },
    };
    const house = worth({ '2025-12-31': 300, '2026-07-01': 330 });
    const now = new Date('2026-12-24T18:00:00Z');
    const until = (end: string) => standingAfter(house, [loan], { end: d(end) }, now);
    expect(lastDayOf({ end: d('2026-07-01') }, now)).toBe('2026-06-30');
    expect(until('2026-07-01')).toEqual(standingOf(k(300), k(100 - 6 * 2)));
    expect(lastDayOf({ end: d('2027-01-01') }, now)).toBeUndefined();
    expect(until('2027-01-01')).toEqual(standingOf(k(330), k(100 - 12 * 2)));
  });
});
