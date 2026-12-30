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
} from '@/lib/expenses/entry';
import type { Interval } from '@/lib/expenses/repeating';
import type { FormLike } from '@/lib/tenants/validation';

/**
 * What comes in for a property besides the rent: from its laundry, or for a parking space that is let to
 * somebody who doesn't live there. What a tenant pays by the lease is a payment.
 */

/** What a manager can do something about. */
export class IncomeError extends Error {}

/** In the order of their names. */
export const INCOME_CATEGORIES = [
  'FEES',
  'LAUNDRY',
  'PARKING',
  'STORAGE',
  'VENDING',
  'OTHER',
] as const;

export type IncomeCategoryValue = (typeof INCOME_CATEGORIES)[number];

export const INCOME_CATEGORY_LABELS: Record<IncomeCategoryValue, string> = {
  FEES: 'Fees',
  LAUNDRY: 'Laundry',
  PARKING: 'Parking',
  STORAGE: 'Storage',
  VENDING: 'Vending machines',
  OTHER: 'Other',
};

export function incomeCategoryFrom(value: string | undefined | null): IncomeCategoryValue | null {
  return INCOME_CATEGORIES.includes(value as IncomeCategoryValue)
    ? (value as IncomeCategoryValue)
    : null;
}

/** What it is, whenever it is due. */
export type AnyIncomeInput = Entry<IncomeCategoryValue> & { payer: string | null };
export type IncomeInput = AnyIncomeInput & {
  receivedOn: Date;
  /** How many months until it comes back, if it does. */
  everyMonths?: Interval | null;
};
/** Income that comes back, from its next time on. */
export type RepeatingIncomeInput = AnyIncomeInput & Coming;
export type IncomeProblems = Problems<EntryField | 'payer' | 'receivedOn'>;
export type RepeatingIncomeProblems = Problems<EntryField | 'payer' | keyof Coming>;

function parseAny(form: FormLike) {
  const { entry, problems } = readEntry(form, incomeCategoryFrom);
  const { words: payer, problem } = readWords(form, 'payer', 80);
  const income: AnyIncomeInput | null = entry && { ...entry, payer };
  return { income, problems: problem ? { ...problems, payer: problem } : problems };
}

export function parseIncomeInput(form: FormLike): Parsed<IncomeInput, IncomeProblems> {
  const { income, problems: wrong } = parseAny(form);
  const problems: IncomeProblems = wrong;
  const { day: receivedOn, problem } = readDay(form, 'receivedOn', 'Enter the date it came in.');
  if (problem) problems.receivedOn = problem;
  if (!income || !receivedOn || Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { ...income, receivedOn, everyMonths: readInterval(form) } };
}

/** Whatever was due before today has been entered already. */
export function parseRepeatingIncomeInput(
  form: FormLike,
  today: Date,
): Parsed<RepeatingIncomeInput, RepeatingIncomeProblems> {
  const { income, problems: wrong } = parseAny(form);
  const { coming, problems: when } = readComing(form, today);
  const problems: RepeatingIncomeProblems = { ...wrong, ...when };
  if (!income || !coming || Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { ...income, ...coming } };
}
