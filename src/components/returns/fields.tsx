'use client';

import { useId, useState } from 'react';
import { Field, FormRow, Input, Select } from '@/components/ui';
import type { EntryKind } from '@/lib/expenses/entry';
import {
  daysDue,
  INTERVALS,
  INTERVAL_LABELS,
  intervalFrom,
  nextDue,
  type Interval,
} from '@/lib/expenses/repeating';
import { fullDay } from '@/lib/homes/look';
import { formatMoney } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import type { MortgageProblems } from '@/lib/mortgages/core';
import type { MortgageView } from '@/lib/mortgages/view';
import type { ValueProblems } from '@/lib/worth/core';
import type { ValueRow } from '@/lib/worth/service';
import { SOURCES } from '@/lib/worth/view';
import look from '../look/look.module.css';
import type { Ending } from '../look/useEntry';
import { KINDS, kindOf, partyOf, type EntryView, type RepeatingEntry } from './kinds';
import styles from './entry.module.css';

/** What is wrong with its fields, by their names. */
export type Wrong = Partial<Record<string, string>>;

/** An amount as somebody would type it: "1,850.00" */
export const typed = (cents?: number | null) => (cents == null ? '' : formatMoney(cents).slice(1));

/** Everything about a cost or other income but the property it is for, and the receipts. */
export function EntryFields({
  kind,
  entry,
  day: likely,
  repeating,
  change,
  problems,
}: {
  kind: EntryKind;
  entry?: EntryView;
  /** The day a new one is most likely of, when that isn't today. */
  day?: string;
  /** What it is one time of, as long as there are more to come. */
  repeating?: RepeatingEntry;
  /** Opens that instead. */
  change?: () => void;
  problems: Wrong;
}) {
  const [today] = useState(() => localToday());
  const [day, setDay] = useState(entry?.day ?? likely ?? today);
  const { day: dayField } = KINDS[kind];
  return (
    <>
      <Category kind={kind} chosen={entry?.category} error={problems.category} />
      <FormRow>
        <Amount cents={entry?.amountCents} error={problems.amount} />
        <Field label="Date" error={problems[dayField]}>
          <Input
            name={dayField}
            type="date"
            defaultValue={day}
            onChange={(event) => setDay(event.target.value)}
            required
          />
        </Field>
      </FormRow>
      <FormRow>
        {repeating ? (
          <div className="field">
            <span className="field-label">Repeats</span>
            <span className={styles.repeats}>
              {INTERVAL_LABELS[repeating.everyMonths]}
              <button
                type="button"
                className={look.text}
                aria-label={`Change repeating ${kind}`}
                onClick={change}
              >
                Change
              </button>
            </span>
          </div>
        ) : (
          <Repeats day={day} today={today} />
        )}
        <Party kind={kind} name={entry && partyOf(entry)} problems={problems} />
      </FormRow>
      <Description text={entry?.description} error={problems.description} />
    </>
  );
}

/** Whether it comes back, and what happens then. */
function Repeats({ day, today }: { day: string; today: string }) {
  const [everyMonths, setEveryMonths] = useState<Interval | null>(null);
  return (
    <Field label="Repeats" hint={everyMonths ? toCome(everyMonths, day, today) : undefined}>
      <Select
        name="everyMonths"
        value={everyMonths ?? ''}
        onChange={(event) => setEveryMonths(intervalFrom(event.target.value))}
      >
        <option value="">Never</option>
        <Intervals />
      </Select>
    </Field>
  );
}

const Intervals = () =>
  INTERVALS.map((months) => (
    <option key={months} value={months}>
      {INTERVAL_LABELS[months]}
    </option>
  ));

/** "Next Jan 1, 2027", or that it has come back since. */
function toCome(everyMonths: Interval, day: string, today: string): string | undefined {
  // Also while a year is typed: "0202"
  if (!(day >= '1900')) return undefined;
  const startsOn = new Date(`${day}T00:00:00.000Z`);
  const rhythm = { everyMonths, startsOn, endsOn: null };
  const next = nextDue(rhythm, startsOn)!;
  const missed = daysDue(rhythm, next, new Date(`${today}T00:00:00.000Z`)).length;
  if (missed) return `Adds ${missed} more up to today`;
  return `Next ${fullDay(next.toISOString().slice(0, 10))}`;
}

/** What comes back, from its next time on. */
export function RepeatingFields({ entry, problems }: { entry: RepeatingEntry; problems: Wrong }) {
  const kind = kindOf(entry);
  return (
    <>
      <Category kind={kind} chosen={entry.category} error={problems.category} />
      <FormRow>
        <Amount cents={entry.amountCents} error={problems.amount} />
        <Field label="Repeats" error={problems.everyMonths}>
          <Select name="everyMonths" defaultValue={entry.everyMonths}>
            <Intervals />
          </Select>
        </Field>
      </FormRow>
      <FormRow>
        <Field label="Next" error={problems.nextOn}>
          <Input name="nextOn" type="date" defaultValue={entry.nextOn} required />
        </Field>
        <Field label="Last" optional error={problems.endsOn}>
          <Input name="endsOn" type="date" defaultValue={entry.endsOn ?? ''} />
        </Field>
      </FormRow>
      <Party kind={kind} name={partyOf(entry)} problems={problems} />
      <Description text={entry.description} error={problems.description} />
    </>
  );
}

/** It isn't removed. */
export const STOPPED = 'What was entered so far stays.';
export const stopping = (kind: EntryKind): Ending => ({
  label: 'Stop repeating',
  title: `Stop repeating this ${kind}?`,
  confirm: 'Stop repeating',
  pending: 'Stopping…',
  done: 'No longer repeats',
  failed: 'It could not be stopped. Try again.',
});

const Category = ({
  kind,
  chosen = '',
  error,
}: {
  kind: EntryKind;
  chosen?: string;
  error?: string;
}) => (
  <Field label="Category" error={error}>
    <Select name="category" defaultValue={chosen} required>
      <option value="" disabled>
        Choose a category
      </option>
      {KINDS[kind].categories.map((category) => (
        <option key={category} value={category}>
          {KINDS[kind].labels[category]}
        </option>
      ))}
    </Select>
  </Field>
);
const Amount = ({ cents, error }: { cents?: number; error?: string }) => (
  <Field label="Amount" error={error}>
    <Input
      name="amount"
      inputMode="decimal"
      placeholder="250.00"
      autoComplete="off"
      defaultValue={typed(cents)}
      required
    />
  </Field>
);
/** Who was paid, or who paid. */
function Party({
  kind,
  name,
  problems,
}: {
  kind: EntryKind;
  name?: string | null;
  problems: Wrong;
}) {
  const { party } = KINDS[kind];
  return (
    <Field label={party.label} optional error={problems[party.name]}>
      <Input name={party.name} autoComplete="off" maxLength={80} defaultValue={name ?? ''} />
    </Field>
  );
}
const Description = ({ text, error }: { text?: string | null; error?: string }) => (
  <Field label="Description" optional error={error}>
    <Input name="description" autoComplete="off" maxLength={500} defaultValue={text ?? ''} />
  </Field>
);

/** Everything about a value but the property it is for. */
export function ValueFields({ value, problems }: { value?: ValueRow; problems: ValueProblems }) {
  const sources = useId();
  const [today] = useState(() => localToday());
  return (
    <>
      <FormRow>
        <Field label="Amount" error={problems.amount}>
          <Input
            name="amount"
            inputMode="decimal"
            placeholder="350,000"
            autoComplete="off"
            defaultValue={typed(value?.cents)}
            required
          />
        </Field>
        <Field label="Date" error={problems.valuedOn}>
          <Input
            name="valuedOn"
            type="date"
            max={today}
            defaultValue={value?.on ?? today}
            required
          />
        </Field>
      </FormRow>
      <Field label="Source" optional error={problems.source}>
        <Input
          name="source"
          list={sources}
          autoComplete="off"
          maxLength={80}
          defaultValue={value?.source ?? ''}
        />
      </Field>
      <datalist id={sources}>
        {SOURCES.map((source) => (
          <option key={source} value={source} />
        ))}
      </datalist>
    </>
  );
}

/** Everything about a loan but the property it is for. */
export function MortgageFields({
  mortgage,
  problems,
}: {
  mortgage?: MortgageView;
  problems: MortgageProblems;
}) {
  return (
    <>
      <FormRow>
        <Field
          label="Monthly payment"
          hint="Principal and interest only"
          error={problems.monthlyPayment}
        >
          <Input
            name="monthlyPayment"
            inputMode="decimal"
            placeholder="1,850.00"
            autoComplete="off"
            defaultValue={typed(mortgage?.monthlyCents)}
            required
          />
        </Field>
        <Field label="Lender" optional error={problems.lender}>
          <Input
            name="lender"
            autoComplete="off"
            maxLength={80}
            defaultValue={mortgage?.lender ?? ''}
          />
        </Field>
      </FormRow>
      <FormRow>
        <Field label="First payment" error={problems.firstPaymentOn}>
          <Input
            name="firstPaymentOn"
            type="date"
            defaultValue={mortgage?.firstPaymentOn ?? ''}
            required
          />
        </Field>
        <Field label="Last payment" optional error={problems.lastPaymentOn}>
          <Input name="lastPaymentOn" type="date" defaultValue={mortgage?.lastPaymentOn ?? ''} />
        </Field>
      </FormRow>
      <FormRow>
        <Field
          label="Loan amount"
          hint="For interest and equity"
          optional
          error={problems.loanAmount}
        >
          <Input
            name="loanAmount"
            inputMode="decimal"
            autoComplete="off"
            defaultValue={typed(mortgage?.amountCents)}
          />
        </Field>
        <Field label="Interest rate (%)" optional error={problems.interestRate}>
          <Input
            name="interestRate"
            inputMode="decimal"
            autoComplete="off"
            defaultValue={mortgage?.rate ?? ''}
          />
        </Field>
      </FormRow>
    </>
  );
}
