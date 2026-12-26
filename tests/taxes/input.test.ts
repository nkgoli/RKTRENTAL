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
  const parse = (buildingValue: string, rentedSince: string) =>
    parseBuilding(form({ buildingValue, rentedSince }));

  it('is an amount and a day, or neither', () => {
    expect(parse('$240,000', '2020-03-01')).toEqual({
      ok: true,
      data: { buildingCents: 24_000_000, rentedSince: new Date('2020-03-01') },
    });
    expect(parse('', ' ')).toEqual({ ok: true, data: { buildingCents: null, rentedSince: null } });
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
});
