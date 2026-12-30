import type { FormLike } from '@/lib/tenants/validation';
import {
  readComing,
  readDay,
  readEntry,
  readInterval,
  readWords,
  type Coming,
  type Entry,
  type EntryField,
  type Parsed,
  type Problems,
} from './entry';
import type { Interval } from './repeating';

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
export type CostInput = Entry<ExpenseCategoryValue> & { vendor: string | null };
export type ExpenseInput = CostInput & {
  occurredOn: Date;
  /** How many months until it comes back, if it does. */
  everyMonths?: Interval | null;
};
/** A cost that comes back, from its next time on. */
export type RepeatingInput = CostInput & Coming;
export type ExpenseProblems = Problems<EntryField | 'vendor' | 'occurredOn'>;
export type RepeatingProblems = Problems<EntryField | 'vendor' | keyof Coming>;

function parseCost(form: FormLike) {
  const { entry, problems } = readEntry(form, expenseCategoryFrom);
  const { words: vendor, problem } = readWords(form, 'vendor', 80);
  const cost: CostInput | null = entry && { ...entry, vendor };
  return { cost, problems: problem ? { ...problems, vendor: problem } : problems };
}

export function parseExpenseInput(form: FormLike): Parsed<ExpenseInput, ExpenseProblems> {
  const { cost, problems: wrong } = parseCost(form);
  const problems: ExpenseProblems = wrong;
  const { day: occurredOn, problem } = readDay(
    form,
    'occurredOn',
    'Enter the date of the expense.',
  );
  if (problem) problems.occurredOn = problem;
  if (!cost || !occurredOn || Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { ...cost, occurredOn, everyMonths: readInterval(form) } };
}

/** Whatever was due before today has been entered already. */
export function parseRepeatingInput(
  form: FormLike,
  today: Date,
): Parsed<RepeatingInput, RepeatingProblems> {
  const { cost, problems: wrong } = parseCost(form);
  const { coming, problems: when } = readComing(form, today);
  const problems: RepeatingProblems = { ...wrong, ...when };
  if (!cost || !coming || Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { ...cost, ...coming } };
}
