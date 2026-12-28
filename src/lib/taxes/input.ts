import type { Cents } from '@/lib/ledger/core';
import { parseAmount } from '@/lib/ledger/payment-input';
import { parseIsoDate } from '@/lib/tenants/validation';

/** What a manager can do something about. */
export class TaxError extends Error {}

type Parsed<Data, Problems> = { ok: true; data: Data } | { ok: false; problems: Problems };

/** The field for the interest of one loan. */
export const interestField = (loanId: string) => `interest-${loanId}`;
/** By field. */
export type InterestProblems = Record<string, string>;
export type InterestInput = {
  year: number;
  /** Null: nothing is told, so it is worked out again. */
  loans: { id: string; cents: Cents | null }[];
};

/** What the lenders report for a year. */
export function parseInterest(
  form: FormData,
  thisYear: number,
): Parsed<InterestInput, InterestProblems> {
  const year = Number(form.get('year'));
  if (!Number.isInteger(year) || year < 1900 || year > thisYear)
    throw new TaxError('Choose a year.');
  const problems: InterestProblems = {};
  const loans = [...form.entries()].flatMap(([field, value]) => {
    const id = field.startsWith(interestField('')) && field.slice(interestField('').length);
    if (!id) return [];
    const typed = String(value).trim();
    const cents = parseAmount(typed);
    if (typed && cents === null) problems[field] = 'Enter an amount, like 9,480.00.';
    return [{ id, cents }];
  });
  return Object.keys(problems).length
    ? { ok: false, problems }
    : { ok: true, data: { year, loans } };
}

export type BuildingInput = {
  buildingCents: Cents | null;
  rentedSince: Date | null;
  /** The day it was given up. Null where it wasn't asked, because it still is up for rent. */
  rentedUntil: Date | null;
};
export type BuildingProblems = Partial<
  Record<'buildingValue' | 'rentedSince' | 'rentedUntil', string>
>;
const DAY_MS = 86_400_000;

/** What a home is written off from: both, or neither. One that was given up ends on a day as well. */
export function parseBuilding(form: FormData, now: Date): Parsed<BuildingInput, BuildingProblems> {
  const [value, since, until] = ['buildingValue', 'rentedSince', 'rentedUntil'].map((name) =>
    String(form.get(name) ?? '').trim(),
  );
  const problems: BuildingProblems = {};
  const buildingCents = parseAmount(value);
  const rentedSince = parseIsoDate(since);
  const rentedUntil = parseIsoDate(until);
  if (value || since) {
    if (buildingCents === null) problems.buildingValue = 'Enter an amount, like 240,000.00.';
    if (!rentedSince) problems.rentedSince = 'Enter a date.';
  }
  if (form.has('rentedUntil')) {
    if (!rentedUntil) problems.rentedUntil = 'Enter a date.';
    else if (rentedUntil.getTime() > now.getTime() + DAY_MS)
      problems.rentedUntil = 'This date is in the future.';
    else if (rentedSince && rentedUntil < rentedSince)
      problems.rentedUntil = 'This is before it was up for rent.';
  }
  return Object.keys(problems).length
    ? { ok: false, problems }
    : { ok: true, data: { buildingCents, rentedSince, rentedUntil } };
}
