import { readDay, readWords, type Parsed, type Problems } from '@/lib/expenses/entry';
import type { Cents } from '@/lib/ledger/core';
import { parseDollars } from '@/lib/ledger/payment-input';
import { owedOn, type Borrowed, type LoanTerms } from '@/lib/mortgages/core';
import type { Purchase } from '@/lib/returns/core';
import type { FormLike } from '@/lib/tenants/validation';

/**
 * What a property is worth: the amounts somebody entered, each for its day, and what was paid for it.
 * Nothing is made up for the days between them or for those that came since.
 */

export type ValueInput = { amountCents: Cents; valuedOn: Date; source: string | null };
export type ValueProblems = Problems<'propertyId' | 'amount' | 'valuedOn' | 'source'>;

/** What a manager can do something about. */
export class ValueError extends Error {
  constructor(
    message: string,
    /** What is wrong with it, where that is one of its fields. */
    readonly problems: ValueProblems = {},
  ) {
    super(message);
  }
}

const isoDay = (date: Date) => date.toISOString().slice(0, 10);

/** `today` is the day it is where they are. */
export function parseValueInput(form: FormLike, today: string): Parsed<ValueInput, ValueProblems> {
  const problems: ValueProblems = {};
  const amountCents = parseDollars(String(form.get('amount') ?? ''));
  if (!amountCents) problems.amount = 'Enter an amount, like 350,000.';
  const { day: valuedOn, problem } = readDay(form, 'valuedOn', 'Enter a date.');
  if (problem) problems.valuedOn = problem;
  else if (valuedOn && isoDay(valuedOn) > today) problems.valuedOn = 'This date is in the future.';
  const { words: source, problem: long } = readWords(form, 'source', 80);
  if (long) problems.source = long;
  if (!amountCents || !valuedOn || Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { amountCents, valuedOn, source } };
}

/** An amount for a day (YYYY-MM-DD). */
export type Valued = { on: string; cents: Cents };

/** All that is known of what a property is worth. */
export type Worth<Value extends Valued = Valued> = {
  /** The earliest first. */
  values: readonly Value[];
  purchase: Purchase;
};

/** One of the amounts it was worth: a value, or what was paid for it. */
export type Amount<Value extends Valued = Valued> = {
  /** Not known where nobody said when it was bought. */
  on: string | null;
  cents: Cents;
  /** Null for what was paid. */
  value: Value | null;
};

/** What it was worth over time, the earliest first. */
export function historyOf<Value extends Valued>({
  values,
  purchase: { purchasePriceCents: cents, boughtOn },
}: Worth<Value>): Amount<Value>[] {
  const history = values.map((value): Amount<Value> => {
    const { on, cents } = value;
    return { on, cents, value };
  });
  if (cents) {
    // A value of the day it was bought is the later one.
    const next = boughtOn ? values.findIndex(({ on }) => on >= boughtOn) : 0;
    history.splice(next < 0 ? history.length : next, 0, {
      on: boughtOn ?? null,
      cents,
      value: null,
    });
  }
  return history;
}

/**
 * What tells its worth at the end of a day, or by now: the last amount until then. Before the first one it
 * is what was paid, and where nobody knows that, the first one all the same.
 */
export function amountOn<Value extends Valued>(
  worth: Worth<Value>,
  day?: string,
): Amount<Value> | null {
  const history = historyOf(worth);
  return (
    history.findLast(({ on }) => !on || !day || on <= day) ??
    history.find(({ value }) => !value) ??
    history[0] ??
    null
  );
}

export const worthOn = (worth: Worth, day?: string): Cents | null =>
  amountOn(worth, day)?.cents ?? null;

/** In months, and parts of one. */
function between(from: string, to: string): number {
  const [year, month, day] = from.split('-').map(Number);
  const [lastYear, lastMonth, lastDay] = to.split('-').map(Number);
  return (lastYear - year) * 12 + lastMonth - month + (lastDay - day) / 31;
}

/**
 * How much it gained a year, by the last two amounts that tell: the one until a day, or until now, and
 * the last until `from`. They are a year apart or more, because over less a small mistake in one of them
 * would make a large gain. Null where there are no such two.
 */
export function yearlyGain(worth: Worth, from: string, until?: string): Cents | null {
  const known = historyOf(worth).flatMap(({ on, cents }) => (on ? [{ on, cents }] : []));
  const last = known.findLast(({ on }) => !until || on <= until);
  if (!last) return null;
  const earlier = known.filter(({ on }) => between(on, last.on) >= 12);
  const first = earlier.findLast(({ on }) => on <= from) ?? earlier[0];
  if (!first) return null;
  return Math.round(((last.cents - first.cents) * 12) / between(first.on, last.on));
}

/**
 * For the rates of some months (YYYY-MM): what it was worth at the end of them, and what it gained a
 * year. With this month among them it is what is known by now.
 */
export function worthOver(worth: Worth, months: readonly string[], month: string) {
  const last = months[months.length - 1];
  const until = last < month ? `${last}-31` : undefined;
  return {
    valueCents: worthOn(worth, until),
    yearlyGainCents: yearlyGain(worth, `${months[0]}-01`, until),
  };
}

/** What was borrowed to buy it, or null when nobody said. */
const borrowed = ({
  purchasePriceCents: price,
  downPaymentCents: down,
  loanAmountCents: loan,
}: Purchase) => loan ?? (price && down ? Math.max(0, price - down) : null);

/**
 * What is owed on a property, by what is owed on each of its loans. As long as none is entered, it is what
 * was borrowed to buy it. Null where that can't be told.
 */
export function owedFor(loans: readonly (Cents | null)[], purchase: Purchase): Cents | null {
  if (!loans.length) return borrowed(purchase) ?? 0;
  return loans.reduce<Cents | null>(
    (sum, cents) => (sum === null || cents === null ? null : sum + cents),
    0,
  );
}

/** How a property stands: what it is worth, what is owed on it, and what of it is theirs. */
export type Standing = {
  valueCents: Cents | null;
  owedCents: Cents | null;
  equityCents: Cents | null;
};

export const standingOf = (valueCents: Cents | null, owedCents: Cents | null): Standing => ({
  valueCents,
  owedCents,
  equityCents: valueCents === null || owedCents === null ? null : valueCents - owedCents,
});

/** The last day (YYYY-MM-DD) of a period that is over. */
export const lastDayOf = ({ end }: { end: Date }, now: Date): string | undefined =>
  end <= now ? isoDay(new Date(end.getTime() - 1)) : undefined;

/** The same on the last day of a period, or today when that is still to come. */
export function standingAfter(
  worth: Worth,
  loans: readonly (LoanTerms & Borrowed)[],
  period: { end: Date },
  now: Date,
): Standing {
  const last = lastDayOf(period, now);
  const day = last ? new Date(last) : now;
  const owed = owedFor(
    loans.map((loan) => owedOn(loan, day)),
    worth.purchase,
  );
  return standingOf(worthOn(worth, last), owed);
}

/**
 * Several of them together. Without the value of one or what is owed on it, the rest of the sum wouldn't
 * say what is theirs; one of which nothing at all is known is left out.
 */
export function standingTogether(all: readonly Standing[]): Standing & { known: number } {
  const known = all.filter(({ valueCents }) => valueCents !== null);
  const sum = (pick: (of: Standing) => Cents | null) =>
    all.reduce((total, one) => total + (pick(one) ?? 0), 0);
  const complete = all.every(
    ({ valueCents, owedCents, equityCents }) =>
      equityCents !== null || (valueCents === null && owedCents === 0),
  );
  const valueCents = known.length ? sum((one) => one.valueCents) : null;
  const owedCents = all.every(({ owedCents: owed }) => owed !== null)
    ? sum((one) => one.owedCents)
    : null;
  return {
    ...standingOf(valueCents, complete ? owedCents : null),
    owedCents,
    known: known.length,
  };
}
