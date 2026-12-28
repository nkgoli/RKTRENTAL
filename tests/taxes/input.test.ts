import { describe, expect, it } from 'vitest';
import { interestField, parseBuilding, parseInterest, TaxError } from '@/lib/taxes/input';

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};

describe('the interest that lenders report', () => {
  const parse = (fields: Record<string, string>) => parseInterest(form(fields), 2026);

  it('is entered for each loan, and nothing is nothing', () => {
    expect(
      parse({
        ...{ year: '2025', [interestField('one')]: ' $9,480.12 ', [interestField('two')]: '0' },
        ...{ [interestField('three')]: '', other: 'x' },
      }),
    ).toEqual({
      ok: true,
      data: {
        year: 2025,
        loans: [
          { id: 'one', cents: 948_012 },
          { id: 'two', cents: 0 },
          { id: 'three', cents: null },
        ],
      },
    });
  });

  it('says which amount is none', () => {
    expect(
      parse({ year: '2025', [interestField('one')]: '5', [interestField('two')]: '-5' }),
    ).toEqual({ ok: false, problems: { 'interest-two': 'Enter an amount, like 9,480.00.' } });
  });

  it('is of a year that has begun', () => {
    for (const year of ['2027', '1899', '2025.5', 'now', ''])
      expect(() => parse({ year })).toThrow(TaxError);
    expect(parse({ year: '2026' })).toEqual({ ok: true, data: { year: 2026, loans: [] } });
  });
});

describe('what a home is written off from', () => {
  const parse = (buildingValue: string, rentedSince: string, until: Record<string, string> = {}) =>
    parseBuilding(form({ buildingValue, rentedSince, ...until }), new Date('2026-12-24T15:00Z'));

  it('is an amount and a day, or neither', () => {
    const still = { rentedUntil: null };
    expect(parse('$240,000', '2020-03-01')).toEqual({
      ok: true,
      data: { buildingCents: 24_000_000, rentedSince: new Date('2020-03-01'), ...still },
    });
    expect(parse('', ' ')).toEqual({
      ok: true,
      data: { buildingCents: null, rentedSince: null, ...still },
    });
    expect(parse('240,000', '')).toEqual({ ok: false, problems: { rentedSince: 'Enter a date.' } });
    expect(parse('', '2020-03-01')).toEqual({
      ok: false,
      problems: { buildingValue: 'Enter an amount, like 240,000.00.' },
    });
    expect(parse('a lot', '2020-02-30')).toEqual({
      ok: false,
      problems: {
        buildingValue: 'Enter an amount, like 240,000.00.',
        rentedSince: 'Enter a date.',
      },
    });
  });

  it('ends on a day where the home was given up, whatever else is known', () => {
    const until = (rentedUntil: string, since = '2020-03-01', value = '240,000') => {
      const parsed = parse(value, since, { rentedUntil });
      return parsed.ok ? parsed.data.rentedUntil : parsed.problems;
    };
    expect(until('2026-10-31')).toEqual(new Date('2026-10-31'));
    expect(until('2020-03-01')).toEqual(new Date('2020-03-01'));
    expect(until('2026-10-31', '', '')).toEqual(new Date('2026-10-31'));
    // It can be tomorrow where they are, but no later.
    expect(until('2026-12-25')).toEqual(new Date('2026-12-25'));
    expect(until('2026-12-26')).toEqual({ rentedUntil: 'This date is in the future.' });
    expect(until('2020-02-29')).toEqual({ rentedUntil: 'This is before it was up for rent.' });
    expect(until('')).toEqual({ rentedUntil: 'Enter a date.' });
    expect(until('', '')).toEqual({ rentedSince: 'Enter a date.', rentedUntil: 'Enter a date.' });
  });
});
