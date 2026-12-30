import type { Cents } from '@/lib/ledger/core';
import { parseDollars } from '@/lib/ledger/payment-input';
import { parseIsoDate, type FormLike } from '@/lib/tenants/validation';
import { intervalFrom, type Interval } from './repeating';

/** What is entered by hand about money. */
export type EntryKind = 'cost' | 'income';

/** What a cost and other income have in common, whenever it is due. */
export type Entry<Category extends string> = {
  propertyId: string;
  /** One of its homes. Null for all of it. */
  unitId: string | null;
  category: Category;
  amountCents: Cents;
  description: string | null;
};
export type EntryField = 'propertyId' | 'category' | 'amount' | 'description';

/** When something comes back, from its next time on. */
export type Coming = { everyMonths: Interval; nextOn: Date; endsOn: Date | null };

export type Problems<Field extends string> = Partial<Record<Field, string>>;
export type Parsed<Data, Wrong> = { ok: true; data: Data } | { ok: false; problems: Wrong };

const text = (form: FormLike, name: string) => String(form.get(name) ?? '').trim();

/** What was typed, unless it is too long. */
export function readWords(form: FormLike, name: string, most: number) {
  const words = text(form, name);
  return words.length > most
    ? { words: null, problem: `Use up to ${most} characters.` }
    : { words: words || null };
}

/** Its place, kind and amount, and what it was for. */
export function readEntry<Category extends string>(
  form: FormLike,
  categoryFrom: (value: string) => Category | null,
): { entry: Entry<Category> | null; problems: Problems<EntryField> } {
  const problems: Problems<EntryField> = {};
  const propertyId = text(form, 'propertyId');
  if (!propertyId) problems.propertyId = 'Choose a property.';
  const category = categoryFrom(text(form, 'category'));
  if (!category) problems.category = 'Choose a category.';
  const amountCents = parseDollars(text(form, 'amount'));
  if (!amountCents) problems.amount = 'Enter an amount, like 250.00.';
  const { words: description, problem } = readWords(form, 'description', 500);
  if (problem) problems.description = problem;
  const place = { propertyId, unitId: text(form, 'unitId') || null };
  return {
    entry: category && amountCents ? { ...place, category, amountCents, description } : null,
    problems,
  };
}

/** The day of it. */
export function readDay(form: FormLike, name: string, missing: string) {
  const day = parseIsoDate(text(form, name));
  if (!day) return { day, problem: missing };
  // "202" instead of 2026 makes a date as well.
  return day.getUTCFullYear() < 1900 ? { day: null, problem: 'Check the year.' } : { day };
}

/** How often something comes back, if it does. */
export const readInterval = (form: FormLike) => intervalFrom(text(form, 'everyMonths'));

/** When it comes back. Whatever was due before today has been entered already. */
export function readComing(form: FormLike, today: Date) {
  const problems: Problems<'everyMonths' | 'nextOn' | 'endsOn'> = {};
  const everyMonths = readInterval(form);
  if (!everyMonths) problems.everyMonths = 'Choose how often.';
  const nextOn = parseIsoDate(text(form, 'nextOn'));
  if (!nextOn) problems.nextOn = 'Enter a date.';
  else if (nextOn < today) problems.nextOn = 'Choose a day that is still to come.';
  const endsOn = parseIsoDate(text(form, 'endsOn'));
  if (text(form, 'endsOn') && !endsOn) problems.endsOn = 'Enter a date.';
  else if (nextOn && endsOn && endsOn < nextOn) problems.endsOn = 'This is before the next one.';
  const coming: Coming | null = everyMonths && nextOn ? { everyMonths, nextOn, endsOn } : null;
  return { coming, problems };
}
