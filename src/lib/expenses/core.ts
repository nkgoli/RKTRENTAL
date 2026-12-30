import type { Cents } from '@/lib/ledger/core';
import { parseDollars } from '@/lib/ledger/payment-input';
import { parseIsoDate, type FormLike } from '@/lib/tenants/validation';
import { intervalFrom, type Interval } from './repeating';

/** What a manager can do something about. */
export class ExpenseError extends Error {}

/** In the order of their names. */
export const EXPENSE_CATEGORIES = [
  'ADVERTISING',
  'TRAVEL',
  'CLEANING',
  'COMMISSIONS',
  'HOA',
  'IMPROVEMENTS',
  'INSURANCE',
  'LEGAL',
  'MANAGEMENT',
  'TAXES',
  'REPAIRS',
  'SUPPLIES',
  'UTILITIES',
  'OTHER',
] as const;

export type ExpenseCategoryValue = (typeof EXPENSE_CATEGORIES)[number];

export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategoryValue, string> = {
  ADVERTISING: 'Advertising',
  TRAVEL: 'Car and travel',
  CLEANING: 'Cleaning and maintenance',
  COMMISSIONS: 'Commissions',
  HOA: 'HOA fees',
  IMPROVEMENTS: 'Improvements',
  INSURANCE: 'Insurance',
  LEGAL: 'Legal and accounting',
  MANAGEMENT: 'Management',
  TAXES: 'Property taxes',
  REPAIRS: 'Repairs',
  SUPPLIES: 'Supplies',
  UTILITIES: 'Utilities',
  OTHER: 'Other',
};

/**
 * What it costs to run a home. An improvement, like a new roof, is money that goes into it: it
 * counts among what was spent, but not against what the home earns, nor in its yearly rates.
 */
export const isOperating = (category: string): boolean => category !== 'IMPROVEMENTS';

export function expenseCategoryFrom(value: string | undefined | null): ExpenseCategoryValue | null {
  return EXPENSE_CATEGORIES.includes(value as ExpenseCategoryValue)
    ? (value as ExpenseCategoryValue)
    : null;
}

/** Where a new expense of a property is entered. */
export const addExpenseHref = (propertyId: string): string =>
  `/returns?${new URLSearchParams({ property: propertyId, add: '1' })}#expenses`;

/** What a cost is, whenever it is due. */
export type CostInput = {
  propertyId: string;
  /** One of its homes. Null for all of it. */
  unitId: string | null;
  category: ExpenseCategoryValue;
  amountCents: Cents;
  vendor: string | null;
  description: string | null;
};
export type ExpenseInput = CostInput & {
  occurredOn: Date;
  /** How many months until it comes back, if it does. */
  everyMonths?: Interval | null;
};
/** A cost that comes back, from its next time on. */
export type RepeatingInput = CostInput & {
  everyMonths: Interval;
  nextOn: Date;
  endsOn: Date | null;
};
type CostField = 'propertyId' | 'category' | 'amount' | 'vendor' | 'description';
export type ExpenseProblems = Partial<Record<CostField | 'occurredOn', string>>;
export type RepeatingProblems = Partial<
  Record<CostField | 'everyMonths' | 'nextOn' | 'endsOn', string>
>;

type Parsed<Data, Problems> = { ok: true; data: Data } | { ok: false; problems: Problems };

const textIn = (form: FormLike) => (name: string) => String(form.get(name) ?? '').trim();

function parseCost(form: FormLike) {
  const text = textIn(form);
  const problems: Partial<Record<CostField, string>> = {};
  const propertyId = text('propertyId');
  if (!propertyId) problems.propertyId = 'Choose a property.';
  const category = expenseCategoryFrom(text('category'));
  if (!category) problems.category = 'Choose a category.';
  const amountCents = parseDollars(text('amount'));
  if (!amountCents) problems.amount = 'Enter an amount, like 250.00.';
  const vendor = text('vendor');
  if (vendor.length > 80) problems.vendor = 'Use up to 80 characters.';
  const description = text('description');
  if (description.length > 500) problems.description = 'Use up to 500 characters.';
  const about = { vendor: vendor || null, description: description || null };
  const place = { propertyId, unitId: text('unitId') || null };
  const cost: CostInput | null =
    category && amountCents ? { ...place, category, amountCents, ...about } : null;
  return { cost, problems };
}

export function parseExpenseInput(form: FormLike): Parsed<ExpenseInput, ExpenseProblems> {
  const text = textIn(form);
  const { cost, problems: wrong } = parseCost(form);
  const problems: ExpenseProblems = wrong;
  const occurredOn = parseIsoDate(text('occurredOn'));
  if (!occurredOn) problems.occurredOn = 'Enter the date of the expense.';
  // "202" instead of 2026 makes a date as well.
  else if (occurredOn.getUTCFullYear() < 1900) problems.occurredOn = 'Check the year.';
  if (!cost || !occurredOn || Object.keys(problems).length) return { ok: false, problems };
  return {
    ok: true,
    data: { ...cost, occurredOn, everyMonths: intervalFrom(text('everyMonths')) },
  };
}

/** Whatever was due before today has been entered already. */
export function parseRepeatingInput(
  form: FormLike,
  today: Date,
): Parsed<RepeatingInput, RepeatingProblems> {
  const text = textIn(form);
  const { cost, problems: wrong } = parseCost(form);
  const problems: RepeatingProblems = wrong;
  const everyMonths = intervalFrom(text('everyMonths'));
  if (!everyMonths) problems.everyMonths = 'Choose how often.';
  const nextOn = parseIsoDate(text('nextOn'));
  if (!nextOn) problems.nextOn = 'Enter a date.';
  else if (nextOn < today) problems.nextOn = 'Choose a day that is still to come.';
  const endsOn = parseIsoDate(text('endsOn'));
  if (text('endsOn') && !endsOn) problems.endsOn = 'Enter a date.';
  else if (nextOn && endsOn && endsOn < nextOn) problems.endsOn = 'This is before the next one.';
  if (!cost || !everyMonths || !nextOn || Object.keys(problems).length)
    return { ok: false, problems };
  return { ok: true, data: { ...cost, everyMonths, nextOn, endsOn } };
}
