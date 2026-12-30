import { describe, expect, it } from 'vitest';
import {
  addExpenseHref,
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  expenseCategoryFrom,
  isOperating,
  parseExpenseInput,
  parseRepeatingInput,
} from '@/lib/expenses/core';

const parse = (over: Record<string, string> = {}) =>
  parseExpenseInput(
    new Map(
      Object.entries({
        propertyId: 'maple',
        category: 'REPAIRS',
        amount: '1,850.50',
        occurredOn: '2026-10-15',
        vendor: ' Lone Star Roofing ',
        description: '',
        ...over,
      }),
    ),
  );
const problems = (over: Record<string, string>) => {
  const parsed = parse(over);
  return parsed.ok ? {} : parsed.problems;
};

describe('an expense that is entered', () => {
  it('is kept to the cent and the day', () => {
    expect(parse()).toEqual({
      ok: true,
      data: {
        propertyId: 'maple',
        unitId: null,
        category: 'REPAIRS',
        amountCents: 185_050,
        occurredOn: new Date('2026-10-15T00:00:00.000Z'),
        vendor: 'Lone Star Roofing',
        description: null,
        everyMonths: null,
      },
    });
  });

  it('is for one home where that is chosen', () => {
    const home = (unitId: string) => {
      const parsed = parse({ unitId });
      return parsed.ok ? parsed.data.unitId : parsed.problems;
    };
    expect(['maple-4b', ''].map(home)).toEqual(['maple-4b', null]);
  });

  it('can repeat, in one of the ways there are', () => {
    const every = (everyMonths: string) => {
      const parsed = parse({ everyMonths });
      return parsed.ok ? parsed.data.everyMonths : parsed.problems;
    };
    expect(['', '1', '3', '6', '12'].map(every)).toEqual([null, 1, 3, 6, 12]);
    // Nothing else can be chosen.
    expect(['2', '-1', 'week'].map(every)).toEqual([null, null, null]);
  });

  it('names everything that is missing at once', () => {
    const empty = { propertyId: '', category: '', amount: '', occurredOn: '', vendor: '' };
    expect(problems(empty)).toEqual({
      propertyId: 'Choose a property.',
      category: 'Choose a category.',
      amount: 'Enter an amount, like 250.00.',
      occurredOn: 'Enter the date of the expense.',
    });
    expect(problems({ category: 'NOPE' })).toEqual({ category: 'Choose a category.' });
  });

  it.each(['0', '-5', 'abc', '12.345', '100,000,000.00'])('is not for %s', (amount) => {
    expect(problems({ amount })).toEqual({ amount: 'Enter an amount, like 250.00.' });
  });

  it.each([
    ['2026-02-30', 'Enter the date of the expense.'],
    ['10/15/2026', 'Enter the date of the expense.'],
    ['0202-10-15', 'Check the year.'],
  ])('is not from %s', (occurredOn, problem) => {
    expect(problems({ occurredOn })).toEqual({ occurredOn: problem });
  });

  it('has short notes', () => {
    expect(problems({ vendor: 'v'.repeat(81), description: 'd'.repeat(501) })).toEqual({
      vendor: 'Use up to 80 characters.',
      description: 'Use up to 500 characters.',
    });
    expect(parse({ vendor: 'v'.repeat(80), description: 'd'.repeat(500) }).ok).toBe(true);
  });
});

describe('a cost that repeats', () => {
  const today = new Date('2026-12-26T00:00:00.000Z');
  const change = (over: Record<string, string> = {}) => {
    const parsed = parseRepeatingInput(
      new Map(
        Object.entries({
          propertyId: 'maple',
          category: 'HOA',
          amount: '120',
          everyMonths: '1',
          nextOn: '2027-01-01',
          endsOn: '',
          vendor: '',
          description: ' Dues ',
          ...over,
        }),
      ),
      today,
    );
    return parsed.ok ? parsed.data : parsed.problems;
  };

  it('is changed from its next time on', () => {
    expect(change()).toEqual({
      propertyId: 'maple',
      unitId: null,
      category: 'HOA',
      amountCents: 12_000,
      everyMonths: 1,
      nextOn: new Date('2027-01-01'),
      endsOn: null,
      vendor: null,
      description: 'Dues',
    });
    expect(change({ everyMonths: '12', endsOn: '2027-01-01' })).toMatchObject({
      everyMonths: 12,
      endsOn: new Date('2027-01-01'),
    });
  });

  it('names everything that is missing or wrong at once', () => {
    expect(change({ propertyId: '', amount: '', everyMonths: '2', nextOn: '' })).toEqual({
      propertyId: 'Choose a property.',
      amount: 'Enter an amount, like 250.00.',
      everyMonths: 'Choose how often.',
      nextOn: 'Enter a date.',
    });
    // What was due before is entered already. That of today is entered right away.
    const later = 'Choose a day that is still to come.';
    expect(change({ nextOn: '2026-12-25' })).toEqual({ nextOn: later });
    expect(change({ nextOn: '2026-12-26' })).toMatchObject({ nextOn: new Date('2026-12-26') });
    expect(change({ endsOn: '2026-12-31' })).toEqual({ endsOn: 'This is before the next one.' });
    expect(change({ endsOn: '2027-02-30' })).toEqual({ endsOn: 'Enter a date.' });
  });
});

it('has a name for every category, in alphabetical order, and Other at the end', () => {
  const names = EXPENSE_CATEGORIES.map((category) => EXPENSE_CATEGORY_LABELS[category]);
  expect(names).toHaveLength(14);
  expect(names.at(-1)).toBe('Other');
  expect(names.slice(0, -1)).toEqual([...names.slice(0, -1)].sort((a, b) => a.localeCompare(b)));
  // What makes a property worth more isn't a cost of running it.
  expect(EXPENSE_CATEGORIES.filter((category) => !isOperating(category))).toEqual(['IMPROVEMENTS']);
});

it('knows a category from an address, and nothing else', () => {
  expect(expenseCategoryFrom('TAXES')).toBe('TAXES');
  for (const other of ['taxes', 'constructor', '', undefined, null])
    expect(expenseCategoryFrom(other)).toBeNull();
});

it('links to the form of a property', () => {
  expect(addExpenseHref('P 1')).toBe('/returns?property=P+1&add=1#expenses');
});
