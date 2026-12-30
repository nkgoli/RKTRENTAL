import { describe, expect, it } from 'vitest';
import {
  INCOME_CATEGORIES,
  INCOME_CATEGORY_LABELS,
  incomeCategoryFrom,
  parseIncomeInput,
  parseRepeatingIncomeInput,
} from '@/lib/income/core';

const parse = (over: Record<string, string> = {}) =>
  parseIncomeInput(
    new Map(
      Object.entries({
        ...{ propertyId: 'maple', category: 'PARKING', amount: '1,120.50' },
        ...{ receivedOn: '2026-10-15', payer: ' Sunrise Bakery ', description: '' },
        ...over,
      }),
    ),
  );
const problems = (over: Record<string, string>) => {
  const parsed = parse(over);
  return parsed.ok ? {} : parsed.problems;
};

describe('income that is entered', () => {
  it('is kept to the cent and the day', () => {
    expect(parse()).toEqual({
      ok: true,
      data: {
        ...{ propertyId: 'maple', unitId: null, category: 'PARKING', amountCents: 112_050 },
        ...{ receivedOn: new Date('2026-10-15T00:00:00.000Z'), everyMonths: null },
        ...{ payer: 'Sunrise Bakery', description: null },
      },
    });
  });

  it('is for one home, and repeats, where that is chosen', () => {
    const read = (over: Record<string, string>) => {
      const parsed = parse(over);
      return parsed.ok ? [parsed.data.unitId, parsed.data.everyMonths] : parsed.problems;
    };
    expect(read({ unitId: 'maple-4b', everyMonths: '3' })).toEqual(['maple-4b', 3]);
    expect(read({ unitId: '', everyMonths: '' })).toEqual([null, null]);
    // Nothing else can be chosen.
    expect(read({ everyMonths: '2' })).toEqual([null, null]);
  });

  it('names everything that is missing at once', () => {
    const empty = { propertyId: '', category: '', amount: '', receivedOn: '', payer: '' };
    expect(problems(empty)).toEqual({
      propertyId: 'Choose a property.',
      category: 'Choose a category.',
      amount: 'Enter an amount, like 250.00.',
      receivedOn: 'Enter the date it came in.',
    });
    // What something costs is no income.
    expect(problems({ category: 'TAXES' })).toEqual({ category: 'Choose a category.' });
    // The day of a cost is asked for by another name.
    expect(problems({ receivedOn: '', occurredOn: '2026-10-15' })).toEqual({
      receivedOn: 'Enter the date it came in.',
    });
    expect(problems({ receivedOn: '0202-10-15' })).toEqual({ receivedOn: 'Check the year.' });
    expect(problems({ amount: '-5' })).toEqual({ amount: 'Enter an amount, like 250.00.' });
  });

  it('has short notes', () => {
    expect(problems({ payer: 'p'.repeat(81), description: 'd'.repeat(501) })).toEqual({
      payer: 'Use up to 80 characters.',
      description: 'Use up to 500 characters.',
    });
    expect(parse({ payer: 'p'.repeat(80), description: 'd'.repeat(500) }).ok).toBe(true);
  });
});

describe('income that repeats', () => {
  const today = new Date('2026-12-26T00:00:00.000Z');
  const change = (over: Record<string, string> = {}) => {
    const fields = {
      ...{ propertyId: 'maple', unitId: 'maple-4b', category: 'STORAGE', amount: '80' },
      ...{ everyMonths: '1', nextOn: '2027-01-01', endsOn: '', payer: '', description: ' Cage 3 ' },
      ...over,
    };
    const parsed = parseRepeatingIncomeInput(new Map(Object.entries(fields)), today);
    return parsed.ok ? parsed.data : parsed.problems;
  };

  it('is changed from its next time on', () => {
    expect(change()).toEqual({
      ...{ propertyId: 'maple', unitId: 'maple-4b', category: 'STORAGE', amountCents: 8_000 },
      ...{ everyMonths: 1, nextOn: new Date('2027-01-01'), endsOn: null },
      ...{ payer: null, description: 'Cage 3' },
    });
    const last = new Date('2027-01-01');
    expect(change({ everyMonths: '12', endsOn: '2027-01-01' })).toMatchObject({ endsOn: last });
  });

  it('names everything that is missing or wrong at once', () => {
    const wrong = {
      propertyId: '',
      amount: '',
      everyMonths: '2',
      nextOn: '',
      payer: 'p'.repeat(81),
    };
    expect(change(wrong)).toEqual({
      propertyId: 'Choose a property.',
      amount: 'Enter an amount, like 250.00.',
      everyMonths: 'Choose how often.',
      nextOn: 'Enter a date.',
      payer: 'Use up to 80 characters.',
    });
    // What was due before is entered already. That of today is entered right away.
    const later = 'Choose a day that is still to come.';
    expect(change({ nextOn: '2026-12-25' })).toEqual({ nextOn: later });
    expect(change({ nextOn: '2026-12-26' })).toMatchObject({ nextOn: today });
    expect(change({ endsOn: '2026-12-31' })).toEqual({ endsOn: 'This is before the next one.' });
  });
});

it('has a name for every category, in alphabetical order, and Other at the end', () => {
  const names = INCOME_CATEGORIES.map((category) => INCOME_CATEGORY_LABELS[category]);
  expect(names).toEqual(['Fees', 'Laundry', 'Parking', 'Storage', 'Vending machines', 'Other']);
  expect(Object.keys(INCOME_CATEGORY_LABELS)).toEqual([...INCOME_CATEGORIES]);
});

it('knows a category from an address, and nothing else', () => {
  expect(incomeCategoryFrom('LAUNDRY')).toBe('LAUNDRY');
  for (const other of ['laundry', 'TAXES', 'constructor', '', undefined, null])
    expect(incomeCategoryFrom(other)).toBeNull();
});
