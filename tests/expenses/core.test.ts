import { describe, expect, it } from 'vitest';
import { addExpenseHref, expenseCategoryFrom, parseExpenseInput } from '@/lib/expenses/core';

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
        category: 'REPAIRS',
        amountCents: 185_050,
        occurredOn: new Date('2026-10-15T00:00:00.000Z'),
        vendor: 'Lone Star Roofing',
        description: null,
      },
    });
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

it('knows a category from an address, and nothing else', () => {
  expect(expenseCategoryFrom('TAXES')).toBe('TAXES');
  for (const other of ['taxes', 'constructor', '', undefined, null])
    expect(expenseCategoryFrom(other)).toBeNull();
});

it('links to the form of a property', () => {
  expect(addExpenseHref('P 1')).toBe('/returns?property=P+1&add=1#expenses');
});
