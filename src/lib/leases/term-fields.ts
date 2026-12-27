import { centsToDecimal, toCents } from '@/lib/ledger/core';
import { parseLeaseDate, parseMoney } from './core';
import type { LeaseTermName } from './current';
import type { TermsOptions, TermsUpdate } from './terms';

/** What is wrong with a form about a lease, by the name of the field. */
export type FieldProblems = Partial<Record<string, string>>;

export const EARLIEST = new Date(Date.UTC(1950, 0, 1));
const YEARS_AHEAD = 5;
const LONGEST = 200;

/** The day of the month rent can be due on, and how many days late it can be without a fee. */
export const DUE_DAYS = Array.from({ length: 28 }, (_, index) => index + 1);
const GRACE = [...Array(16).keys(), 20, 30];
/** The ones to choose from, and what it is already. */
export const graceChoices = (days: number) => [...new Set([...GRACE, days])].sort((a, b) => a - b);
export const graceText = (days: number) =>
  days ? `${days} ${days === 1 ? 'day' : 'days'}` : 'The due day';

export function readStart(text: string, problems: FieldProblems, now: Date): Date | null {
  const startDate = parseLeaseDate(text);
  const latest = new Date(Date.UTC(now.getUTCFullYear() + YEARS_AHEAD, 11, 31));
  if (startDate && startDate >= EARLIEST && startDate <= latest) return startDate;
  problems.startDate = 'Enter the first day.';
  return null;
}

export function readRent(text: string, problems: FieldProblems): string | null {
  const rent = parseMoney(text);
  if (rent && Number(rent) > 0) return rent;
  problems.monthlyRent = 'Enter the rent.';
  return null;
}

export function readDueDay(text: string, problems: FieldProblems): number | null {
  const day = Number(text);
  if (DUE_DAYS.includes(day)) return day;
  problems.rentDueDay = 'Choose a day.';
  return null;
}

/** Left empty, there is none. */
export function readAmount(name: string, text: string, problems: FieldProblems): string {
  const amount = parseMoney(text || '0');
  if (!amount) problems[name] = 'Enter an amount.';
  return amount ?? '0.00';
}

export function readGraceDays(text: string, problems: FieldProblems): number {
  const days = Number(text || 0);
  if (!Number.isInteger(days) || days < 0 || days > 31) problems.graceDays = 'Enter 0 to 31 days.';
  return days;
}

/** All that can be changed about a lease that runs, as the form holds it. */
export type TermValues = Record<
  | 'startDate'
  | 'endDate'
  | 'term'
  | 'monthlyRent'
  | 'rentDueDay'
  | 'lateFee'
  | 'graceDays'
  | 'deposit'
  | 'petDeposit'
  | 'moveInFee'
  | 'prorateFirstMonth'
  | 'prorateLastMonth'
  | 'occupants',
  string
>;
export type TermName = keyof TermValues;

const AMOUNTS: readonly TermName[] = [
  'monthlyRent',
  'lateFee',
  'deposit',
  'petDeposit',
  'moveInFee',
];
export const RENT: readonly TermName[] = ['monthlyRent', 'rentDueDay'];
const TERMS: readonly LeaseTermName[] = ['FIXED', 'FIXED_THEN_MONTHLY', 'MONTHLY'];
/** Since its first day. */
export const FROM_START = 'start';

type Amount = { toString(): string };
const plain = (amount: Amount) => {
  const cents = toCents(amount);
  return cents ? centsToDecimal(cents).replace(/\.00$/, '') : '';
};
const isoDay = (day: Date) => day.toISOString().slice(0, 10);
const yesNo = (isOn: boolean) => (isOn ? 'yes' : 'no');

/** What a lease says, the way the form holds it. */
export const termValues = (lease: {
  startDate: Date;
  endDate: Date;
  term: LeaseTermName;
  monthlyRent: Amount;
  rentDueDay: number;
  lateFee: Amount;
  graceDays: number;
  deposit: Amount;
  petDeposit: Amount;
  moveInFee: Amount;
  prorateFirstMonth: boolean;
  prorateLastMonth: boolean;
  occupants: string | null;
}): TermValues => ({
  startDate: isoDay(lease.startDate),
  // The one that is kept for a lease from month to month only closes its first month.
  endDate: lease.term === 'MONTHLY' ? '' : isoDay(lease.endDate),
  term: lease.term,
  monthlyRent: plain(lease.monthlyRent),
  rentDueDay: String(lease.rentDueDay),
  lateFee: plain(lease.lateFee),
  graceDays: String(lease.graceDays),
  deposit: plain(lease.deposit),
  petDeposit: plain(lease.petDeposit),
  moveInFee: plain(lease.moveInFee),
  prorateFirstMonth: yesNo(lease.prorateFirstMonth),
  prorateLastMonth: yesNo(lease.prorateLastMonth),
  occupants: lease.occupants ?? '',
});

/** The fields that say something else by now. "1,500.00" is what "1500" was. */
export function changedTerms(before: TermValues, after: TermValues): TermName[] {
  const read = (name: TermName, text: string) =>
    AMOUNTS.includes(name) ? (parseMoney(text || '0') ?? text) : text.trim();
  return (Object.keys(before) as TermName[]).filter(
    (name) =>
      read(name, before[name]) !== read(name, after[name]) &&
      !(name === 'endDate' && after.term === 'MONTHLY'),
  );
}

export type TermsChange = { terms: TermsUpdate } & Required<
  Pick<TermsOptions, 'from' | 'signatures' | 'confirmed'>
>;

/** Reads what was changed. A field that isn't named says what it did. */
export function parseTermsChange(
  form: FormData,
  now: Date,
): { ok: true; data: TermsChange } | { ok: false; problems: FieldProblems } {
  const problems: FieldProblems = {};
  const text = (name: string) => String(form.get(name) ?? '').trim();
  const terms: TermsUpdate = {};
  const read: { [Name in TermName]: () => void } = {
    startDate: () => {
      terms.startDate = readStart(text('startDate'), problems, now) ?? undefined;
    },
    endDate: () => {
      const endDate = parseLeaseDate(text('endDate'));
      if (endDate) terms.endDate = endDate;
      else problems.endDate = 'Enter the last day.';
    },
    term: () => {
      terms.term = TERMS.find((term) => term === text('term'));
    },
    monthlyRent: () => {
      terms.monthlyRent = readRent(text('monthlyRent'), problems) ?? undefined;
    },
    rentDueDay: () => {
      terms.rentDueDay = readDueDay(text('rentDueDay'), problems) ?? undefined;
    },
    lateFee: () => {
      terms.lateFee = readAmount('lateFee', text('lateFee'), problems);
    },
    graceDays: () => {
      terms.graceDays = readGraceDays(text('graceDays'), problems);
    },
    deposit: () => {
      terms.deposit = readAmount('deposit', text('deposit'), problems);
    },
    petDeposit: () => {
      terms.petDeposit = readAmount('petDeposit', text('petDeposit'), problems);
    },
    moveInFee: () => {
      terms.moveInFee = readAmount('moveInFee', text('moveInFee'), problems);
    },
    prorateFirstMonth: () => {
      terms.prorateFirstMonth = text('prorateFirstMonth') === 'yes';
    },
    prorateLastMonth: () => {
      terms.prorateLastMonth = text('prorateLastMonth') === 'yes';
    },
    occupants: () => {
      terms.occupants = text('occupants') || null;
      if (text('occupants').length > LONGEST)
        problems.occupants = `Keep this to ${LONGEST} characters.`;
    },
  };
  for (const [name, take] of Object.entries(read)) if (form.has(name)) take();

  const from = parseLeaseDate(text('from'));
  if (RENT.some((name) => form.has(name)) && !from && text('from') !== FROM_START)
    problems.from = 'Choose a day.';
  if (Object.keys(problems).length) return { ok: false, problems };
  const signatures = text('signatures');
  return {
    ok: true,
    data: {
      terms,
      from,
      signatures: signatures === 'keep' || signatures === 'again' ? signatures : 'ask',
      confirmed: text('confirmed') === 'yes',
    },
  };
}
