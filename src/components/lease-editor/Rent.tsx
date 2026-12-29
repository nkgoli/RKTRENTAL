'use client';

import { useId } from 'react';
import look from '@/components/look/look.module.css';
import { leaseLimits } from '@/lib/lease-create/fees';
import { monthDay } from '@/lib/homes/look';
import { amountText, ordinal } from '@/lib/lease-create/format';
import { money, moveInCharges } from '@/lib/lease-create/lease-summary';
import type { WizardDraft } from '@/lib/lease-create/types';
import { termOf } from '@/lib/lease-create/validation';
import { amountOf, withAmount } from '@/lib/lease-create/value-sources';
import { toCents } from '@/lib/ledger/core';
import { endsMidMonth, prorateLastMonth } from '@/lib/ledger/lease-setup';
import { dateInput, parseLeaseDate, parseMoney } from '@/lib/leases/core';
import { goesOn } from '@/lib/leases/current';
import { Fold, LimitNote, SelectField, TextField, Toggle, type PartProps } from './controls';
import styles from './editor.module.css';

const DAYS = Array.from({ length: 28 }, (_, index) => index + 1);
const FEES = [
  ['Move-in', 'moveInFee', 'move_in_fee MOVE_IN_FEE'],
  ['Returned payment', 'returnedPaymentFee', 'returned_payment_fee RETURNED_FEE'],
  ['Key replacement', 'keyFee', 'key_fee KEY_FEE'],
] as const;

/** What the last month comes to. A lease that goes on has no last day yet, so nobody can say. */
function lastRent(draft: WizardDraft): { cents: number } | null {
  if (goesOn({ term: termOf(draft) })) return { cents: 0 };
  const start = parseLeaseDate(draft.startDate);
  const end = parseLeaseDate(draft.endDate);
  if (!start || !end || !endsMidMonth(start, end, draft.rentDueDay)) return null;
  const rent = toCents(parseMoney(draft.monthlyRent) ?? '0');
  const part = draft.prorateLastMonth && prorateLastMonth(start, rent, end, draft.rentDueDay);
  return { cents: part ? part.cents : rent };
}

/** How much is paid, when, and what being late costs. */
export function Rent({ draft, update, errors }: PartProps) {
  const id = useId();
  const start = parseLeaseDate(draft.startDate);
  const midMonth = start !== null && start.getUTCDate() !== draft.rentDueDay;
  const limits = leaseLimits(draft);
  const limit = (part: string) => limits.find((problem) => problem.part === part);
  // The rent alone, as the wording says it.
  const part = midMonth
    ? moveInCharges({ ...draft, extras: [], prorateFirstMonth: true })?.rows.find((row) =>
        /prorated/i.test(row.label),
      )
    : undefined;
  const first = midMonth
    ? moveInCharges({ ...draft, prorateFirstMonth: false })?.recurring[0]
    : undefined;
  const last = lastRent(draft);
  return (
    <section className={styles.sec} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Rent</h2>
      <div className={look.two}>
        <TextField
          label="Each month"
          kind="money"
          value={draft.monthlyRent}
          error={errors.monthlyRent}
          shows="monthly_rent"
          onChange={(monthlyRent) => update({ monthlyRent })}
        />
        <SelectField
          label="Due on the"
          value={draft.rentDueDay}
          error={errors.rentDueDay}
          shows="rent_due_day"
          onChange={(day) => update({ rentDueDay: Number(day) })}
        >
          {DAYS.map((day) => (
            <option key={day} value={day}>
              {ordinal(day)}
            </option>
          ))}
        </SelectField>
        <TextField
          label="Deposit"
          kind="money"
          value={draft.deposit}
          error={errors.deposit}
          shows="security_deposit SECURITY_DEPOSIT"
          note={
            Number(draft.heldDeposit) > 0
              ? `${amountText(draft.heldDeposit)} already held`
              : undefined
          }
          onChange={(deposit) => update({ deposit })}
        />
        <div className={styles.half}>
          <TextField
            label="Late after"
            kind="days"
            value={draft.graceDays < 0 ? '' : String(draft.graceDays)}
            error={errors.graceDays}
            shows="grace_period_days"
            onChange={(days) => {
              const digits = days.replace(/\D/g, '').slice(0, 3);
              update({ graceDays: digits ? Number(digits) : -1 });
            }}
          />
          <TextField
            label="Late fee"
            kind="money"
            placeholder="None"
            value={amountOf(draft, 'lateFee')}
            error={errors.lateFee}
            shows="late_fee LATE_FEE"
            onChange={(value) => update(withAmount('lateFee', value))}
          />
        </div>
      </div>
      <LimitNote problem={limit('deposit')} update={update} />
      <LimitNote problem={limit('graceDays')} update={update} />
      <LimitNote problem={limit('lateFee')} update={update} />
      {midMonth && (
        <Toggle
          label="Prorate first month"
          on={draft.prorateFirstMonth}
          shows="PRORATED RENT_STARTS_LATER first_period prorated_rent first_rent_date"
          onChange={(prorateFirstMonth) => update({ prorateFirstMonth })}
        >
          {draft.prorateFirstMonth
            ? part && money(part.amountCents)
            : first && `First rent ${monthDay(dateInput(first.date))}`}
        </Toggle>
      )}
      {last && (
        <Toggle
          label="Prorate last month"
          on={draft.prorateLastMonth}
          shows="PRORATED_END PRORATED_MOVE_OUT last_period last_rent"
          onChange={(prorateLastMonth) => update({ prorateLastMonth })}
        >
          {last.cents > 0 && money(last.cents)}
        </Toggle>
      )}
    </section>
  );
}

/** Fees most leases do without. */
export function MoreFees({ draft, update, errors }: PartProps) {
  const charged = FEES.filter(([, field]) => amountOf(draft, field).trim()).map(([label]) => label);
  return (
    <Fold name="More fees" says={charged.join(', ') || 'None'}>
      {FEES.map(([label, field, shows]) => (
        <TextField
          key={field}
          label={label}
          kind="money"
          placeholder="None"
          value={amountOf(draft, field)}
          error={errors[field]}
          shows={shows}
          onChange={(value) => update(withAmount(field, value))}
        />
      ))}
    </Fold>
  );
}
