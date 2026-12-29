'use client';

import { useState } from 'react';
import { typed } from '@/components/returns/fields';
import { cx, Field, FormRow, Input, Select } from '@/components/ui';
import { shortDay } from '@/lib/homes/look';
import { FROM_START } from '@/lib/leases/term-fields';
import type { ExtraMonths, ExtraView } from '@/lib/ledger/extras';
import { parseDollars, type ExtraProblems } from '@/lib/ledger/payment-input';
import { localToday } from '@/lib/local-day';
import look from '../look/look.module.css';

/** How what is charged with the rent is told apart from what is taken off it. */
export const EXTRA_WAYS = { monthly: 'Monthly', discount: 'Discount' } as const;
export type ExtraWay = keyof typeof EXTRA_WAYS;
export const wayOf = ({ cents }: Pick<ExtraView, 'cents'>): ExtraWay =>
  cents < 0 ? 'discount' : 'monthly';
export const nounOf = (way: string) => (way === 'discount' ? 'discount' : 'charge');

const NO_END = '';
const FAILED = 'The months could not be loaded. Try again.';

/** What kind of a charge it is. */
export function Ways<Way extends string>({
  ways,
  chosen,
  choose,
}: {
  ways: Readonly<Record<Way, string>>;
  chosen: Way;
  choose: (way: Way, form: HTMLFormElement | null) => void;
}) {
  return (
    <div className={cx(look.seg, look.wide)} role="radiogroup" aria-label="Kind of charge">
      {(Object.keys(ways) as Way[]).map((way) => (
        <label key={way}>
          <input
            type="radio"
            name="way"
            value={way}
            checked={way === chosen}
            data-autofocus={way === chosen || undefined}
            onChange={({ currentTarget }) => choose(way, currentTarget.form)}
          />
          {ways[way]}
        </label>
      ))}
    </div>
  );
}

/** A month, and the day that stands for it. */
type Choice = { month: string; day: string };
const options = (choices: readonly Choice[], today: string) =>
  choices.map(({ month, day }) => (
    <option key={month} value={month}>
      {shortDay(day, today)}
    </option>
  ));
/** With the one it has, whatever became of that month since. */
const withOwn = (choices: Choice[], month?: string | null, day?: string | null): Choice[] =>
  month && day && !choices.some((one) => one.month === month)
    ? [...choices, { month, day }].sort((a, b) => (a.month < b.month ? -1 : 1))
    : choices;

export type MonthsProps = {
  /** Null until they are here. */
  choices: ExtraMonths | null;
  /** They are on their way. */
  loading?: boolean;
  failed?: boolean;
};

/** What is charged with the rent of some months, or taken off it: what for, how much, and when. */
export function ExtraFields({
  discount,
  extra,
  words,
  choices,
  loading,
  failed,
  problems,
}: MonthsProps & {
  discount: boolean;
  /** The one to put right. */
  extra?: ExtraView;
  /** What somebody typed already, when it was to be charged once. */
  words?: { name: string; amount: string };
  problems: ExtraProblems;
}) {
  const [today] = useState(() => localToday());
  const [amount, setAmount] = useState(
    extra ? typed(Math.abs(extra.cents)) : (words?.amount ?? ''),
  );
  // Undefined as long as nobody has chosen: then it is what is meant most of the time.
  const [from, setFrom] = useState(extra && ((extra.starts && extra.from) || FROM_START));
  const [until, setUntil] = useState(extra && (extra.until ?? NO_END));
  // It stays chosen while the amount is typed again.
  const [since, setSince] = useState('');

  const { months = [], first = '', usual = null, whole = null } = choices ?? {};
  // As much is taken off as it says only in a month that is whole.
  const meant = usual ?? (discount ? whole : null) ?? FROM_START;
  const start = from ?? (choices ? meant : '');
  const starts = withOwn(
    months.filter(({ month }) => month > first).map(({ month, from: day }) => ({ month, day })),
    extra?.starts && extra.from,
    extra?.starts,
  );
  const ends = withOwn(
    months.map(({ month, until: day }) => ({ month, day })),
    extra?.until,
    extra?.ends,
  ).filter(({ month }) => start === FROM_START || month >= start);
  const isEnd = until === NO_END || ends.some(({ month }) => month === until);
  // Money off is for the one month, unless somebody says otherwise.
  const end = (isEnd ? until : discount && ends[0]?.month) || NO_END;

  const cents = (parseDollars(amount) ?? 0) * (discount ? -1 : 1);
  return (
    <>
      <FormRow>
        <Field label="Name" error={problems.name}>
          <Input
            name="name"
            autoComplete="off"
            maxLength={100}
            placeholder={discount ? 'Move-in special' : 'Parking'}
            defaultValue={extra?.name ?? words?.name ?? ''}
            required
          />
        </Field>
        <Field label={discount ? 'Off each month' : 'Each month'} error={problems.amount}>
          <Input
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            placeholder={discount ? '100.00' : '50.00'}
            value={amount}
            onChange={({ target }) => setAmount(target.value)}
            required
          />
        </Field>
      </FormRow>
      <FormRow>
        <Field label="Starts" error={problems.from ?? (failed ? FAILED : undefined)}>
          <Select name="from" value={start} onChange={({ target }) => setFrom(target.value)}>
            {!start && <option value="">{loading ? 'Loading…' : ''}</option>}
            <option value={FROM_START}>Lease start</option>
            {options(starts, today)}
          </Select>
        </Field>
        <Field label="Ends" error={problems.until}>
          <Select name="until" value={end} onChange={({ target }) => setUntil(target.value)}>
            <option value={NO_END}>No end</option>
            {options(ends, today)}
          </Select>
        </Field>
      </FormRow>
      {extra?.halfway && cents !== extra.cents && (
        <SinceField
          label="Counts from"
          chosen={since}
          choose={setSince}
          {...{ choices, loading, failed }}
          from={start}
          until={end}
          problem={problems.since}
        />
      )}
    </>
  );
}

/** Since when a change counts, for one that somebody was charged with already. */
export function SinceField({
  label,
  chosen,
  choose,
  choices,
  loading,
  failed,
  from,
  until,
  problem,
}: MonthsProps & {
  label: string;
  /** Empty as long as nobody has chosen: then it is the next month that nobody was charged for. */
  chosen: string;
  choose: (month: string) => void;
  /** The first and the last month it has. */
  from: string;
  until: string;
  problem?: string;
}) {
  const [today] = useState(() => localToday());
  const { months = [], first = '', usual = null } = choices ?? {};
  const start = from === FROM_START ? first : from;
  const later = months
    .filter(({ month }) => month > start && (!until || month <= until))
    .map(({ month, from: day }) => ({ month, day }));
  const isLater = (since: string | null) => later.some(({ month }) => month === since);
  const since = [chosen, usual].find(isLater) ?? FROM_START;
  if (choices && !later.length) return null;
  return (
    <Field label={label} error={problem ?? (failed ? FAILED : undefined)}>
      <Select
        name="since"
        value={!choices ? '' : chosen === FROM_START ? chosen : since}
        onChange={({ target }) => choose(target.value)}
      >
        {/* Nothing is changed for all along just because nobody waited. */}
        {!choices && <option value="">{loading ? 'Loading…' : ''}</option>}
        <option value={FROM_START}>The start</option>
        {options(later, today)}
      </Select>
    </Field>
  );
}
