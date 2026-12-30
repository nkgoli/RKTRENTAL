'use client';

import { useState } from 'react';
import { Field, FormRow, Input, Select } from '@/components/ui';
import {
  EXPENSE_CATEGORIES,
  EXPENSE_CATEGORY_LABELS,
  type ExpenseCategoryValue,
  type ExpenseProblems,
  type RepeatingProblems,
} from '@/lib/expenses/core';
import {
  daysDue,
  INTERVALS,
  INTERVAL_LABELS,
  intervalFrom,
  nextDue,
  type Interval,
} from '@/lib/expenses/repeating';
import type { ExpenseView, RepeatingView } from '@/lib/expenses/view';
import { fullDay } from '@/lib/homes/look';
import { formatMoney } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import type { MortgageProblems } from '@/lib/mortgages/core';
import type { MortgageView } from '@/lib/mortgages/view';
import look from '../look/look.module.css';
import type { Ending } from '../look/useEntry';
import styles from './entry.module.css';

/** An amount as somebody would type it: "1,850.00" */
export const typed = (cents?: number | null) => (cents == null ? '' : formatMoney(cents).slice(1));

/** Everything about a cost but the property it is for, and its receipts. */
export function ExpenseFields({
  expense,
  day: likely,
  repeating,
  change,
  problems,
}: {
  expense?: ExpenseView;
  /** The day a new one is most likely of, when that isn't today. */
  day?: string;
  /** What it is one time of, as long as there are more to come. */
  repeating?: RepeatingView;
  /** Opens that instead. */
  change?: () => void;
  problems: ExpenseProblems;
}) {
  const [today] = useState(() => localToday());
  const [day, setDay] = useState(expense?.day ?? likely ?? today);
  return (
    <>
      <Category chosen={expense?.category} error={problems.category} />
      <FormRow>
        <Amount cents={expense?.amountCents} error={problems.amount} />
        <Field label="Date" error={problems.occurredOn}>
          <Input
            name="occurredOn"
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
                aria-label="Change repeating cost"
                onClick={change}
              >
                Change
              </button>
            </span>
          </div>
        ) : (
          <Repeats day={day} today={today} />
        )}
        <Vendor name={expense?.vendor} error={problems.vendor} />
      </FormRow>
      <Description text={expense?.description} error={problems.description} />
    </>
  );
}

/** Whether a cost comes back, and what happens then. */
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

/** A cost that repeats, from its next time on. */
export function RepeatingFields({
  cost,
  problems,
}: {
  cost: RepeatingView;
  problems: RepeatingProblems;
}) {
  return (
    <>
      <Category chosen={cost.category} error={problems.category} />
      <FormRow>
        <Amount cents={cost.amountCents} error={problems.amount} />
        <Field label="Repeats" error={problems.everyMonths}>
          <Select name="everyMonths" defaultValue={cost.everyMonths}>
            <Intervals />
          </Select>
        </Field>
      </FormRow>
      <FormRow>
        <Field label="Next" error={problems.nextOn}>
          <Input name="nextOn" type="date" defaultValue={cost.nextOn} required />
        </Field>
        <Field label="Last" optional error={problems.endsOn}>
          <Input name="endsOn" type="date" defaultValue={cost.endsOn ?? ''} />
        </Field>
      </FormRow>
      <Vendor name={cost.vendor} error={problems.vendor} />
      <Description text={cost.description} error={problems.description} />
    </>
  );
}

/** It isn't removed. */
export const STOPPED = 'What was entered so far stays.';
export const STOPPING: Ending = {
  label: 'Stop repeating',
  title: 'Stop repeating this cost?',
  confirm: 'Stop repeating',
  pending: 'Stopping…',
  done: 'No longer repeats',
  failed: 'It could not be stopped. Try again.',
};

const Category = ({
  chosen = '',
  error,
}: {
  chosen?: ExpenseCategoryValue | '';
  error?: string;
}) => (
  <Field label="Category" error={error}>
    <Select name="category" defaultValue={chosen} required>
      <option value="" disabled>
        Choose a category
      </option>
      {EXPENSE_CATEGORIES.map((category) => (
        <option key={category} value={category}>
          {EXPENSE_CATEGORY_LABELS[category]}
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
const Vendor = ({ name, error }: { name?: string | null; error?: string }) => (
  <Field label="Vendor" optional error={error}>
    <Input name="vendor" autoComplete="off" maxLength={80} defaultValue={name ?? ''} />
  </Field>
);
const Description = ({ text, error }: { text?: string | null; error?: string }) => (
  <Field label="Description" optional error={error}>
    <Input name="description" autoComplete="off" maxLength={500} defaultValue={text ?? ''} />
  </Field>
);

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
          hint="For the interest in Taxes"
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
