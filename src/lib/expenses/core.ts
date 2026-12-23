import type { Cents } from '@/lib/ledger/core';
import { parseDollars } from '@/lib/ledger/payment-input';
import { parseIsoDate, type FormLike } from '@/lib/tenants/validation';

export const EXPENSE_CATEGORIES = [
  'TAXES',
  'INSURANCE',
  'REPAIRS',
  'MANAGEMENT',
  'UTILITIES',
  'OTHER',
] as const;

export type ExpenseCategoryValue = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategoryValue, string> = {
  TAXES: 'Property taxes',
  INSURANCE: 'Insurance',
  REPAIRS: 'Repairs and maintenance',
  MANAGEMENT: 'Management fees',
  UTILITIES: 'Utilities',
  OTHER: 'Other (admin, landscaping)',
};

export function expenseCategoryFrom(value: string | undefined | null): ExpenseCategoryValue | null {
  return EXPENSE_CATEGORIES.includes(value as ExpenseCategoryValue)
    ? (value as ExpenseCategoryValue)
    : null;
}

/** Where a new expense of a property is entered. */
export const addExpenseHref = (propertyId: string): string =>
  `/returns?${new URLSearchParams({ property: propertyId, add: '1' })}#expenses`;

export type ExpenseInput = {
  propertyId: string;
  category: ExpenseCategoryValue;
  amountCents: Cents;
  occurredOn: Date;
  vendor: string | null;
  description: string | null;
};
export type ExpenseField =
  'propertyId' | 'category' | 'amount' | 'occurredOn' | 'vendor' | 'description';
export type ExpenseProblems = Partial<Record<ExpenseField, string>>;

export function parseExpenseInput(
  form: FormLike,
): { ok: true; data: ExpenseInput } | { ok: false; problems: ExpenseProblems } {
  const text = (name: ExpenseField) => String(form.get(name) ?? '').trim();
  const problems: ExpenseProblems = {};
  const propertyId = text('propertyId');
  if (!propertyId) problems.propertyId = 'Choose a property.';
  const category = expenseCategoryFrom(text('category'));
  if (!category) problems.category = 'Choose a category.';
  const amountCents = parseDollars(text('amount'));
  if (!amountCents) problems.amount = 'Enter an amount, like 250.00.';
  const occurredOn = parseIsoDate(text('occurredOn'));
  if (!occurredOn) problems.occurredOn = 'Enter the date of the expense.';
  // "202" instead of 2026 makes a date as well.
  else if (occurredOn.getUTCFullYear() < 1900) problems.occurredOn = 'Check the year.';
  const vendor = text('vendor');
  if (vendor.length > 80) problems.vendor = 'Use up to 80 characters.';
  const description = text('description');
  if (description.length > 500) problems.description = 'Use up to 500 characters.';
  if (!category || !amountCents || !occurredOn || Object.keys(problems).length)
    return { ok: false, problems };
  return {
    ok: true,
    data: {
      propertyId,
      category,
      amountCents,
      occurredOn,
      vendor: vendor || null,
      description: description || null,
    },
  };
}
