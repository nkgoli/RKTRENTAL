'use client';

import { ChargeTable } from '@/components/lease-document/LeaseSheet';
import { leaseLimits } from '@/lib/lease-create/fees';
import { amountText, longDate, ordinal } from '@/lib/lease-create/format';
import { money, moveInCharges } from '@/lib/lease-create/lease-summary';
import type { WizardDraft } from '@/lib/lease-create/types';
import { termOf } from '@/lib/lease-create/validation';
import { amountOf, withAmount } from '@/lib/lease-create/value-sources';
import { toCents } from '@/lib/ledger/core';
import { endsMidMonth, prorateLastMonth } from '@/lib/ledger/lease-setup';
import { parseLeaseDate, parseMoney } from '@/lib/leases/core';
import { goesOn } from '@/lib/leases/current';
import { LimitNote, SelectField, TextField, Toggle, type StepProps } from './controls';
import styles from './lease-builder.module.css';

const DAYS = Array.from({ length: 28 }, (_, index) => index + 1);

/** What starting the lease charges today, from the same rules the ledger uses. */
export function MoveInCharges({ draft, today }: { draft: WizardDraft; today: string }) {
  const start = parseLeaseDate(draft.startDate);
  const moveIn = moveInCharges(draft, parseLeaseDate(today) ?? undefined);
  if (!start || !moveIn || !parseMoney(draft.monthlyRent)) return null;
  const [next] = moveIn.recurring;
  const total = draft.heldDeposit ? 'Due at start' : 'Due at move-in';
  return (
    <div className={styles.receipt} data-testid="charges-preview">
      <ChargeTable
        label={total}
        rows={[
          ...moveIn.rows.map((row) => ({
            label: row.label,
            when: '',
            amount: money(row.amountCents),
          })),
          {
            label: total,
            when: longDate(start),
            amount: money(moveIn.totalCents),
            total: true,
          },
          ...(next
            ? [{ label: 'Next rent', when: longDate(next.date), amount: money(next.amountCents) }]
            : []),
        ]}
      />
    </div>
  );
}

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

export function RentStep({ draft, update, errors, today }: StepProps & { today: string }) {
  const start = parseLeaseDate(draft.startDate);
  const midMonth = start !== null && start.getUTCDate() !== draft.rentDueDay;
  const limit = (part: string) => leaseLimits(draft).find((problem) => problem.part === part);
  const fee = (label: string, field: 'lateFee' | 'moveInFee' | 'returnedPaymentFee' | 'keyFee') => ({
    label,
    money: true,
    placeholder: 'None',
    value: amountOf(draft, field),
    error: errors[field],
    onChange: (value: string) => update(withAmount(field, value)),
  });
  const partial = midMonth ? moveInCharges({ ...draft, prorateFirstMonth: true }) : null;
  const prorated = partial?.rows.find((row) => /prorated/i.test(row.label));
  const firstRent = midMonth
    ? moveInCharges({ ...draft, prorateFirstMonth: false })?.recurring[0]
    : undefined;
  const last = lastRent(draft);
  return (
    <>
      <div className={styles.row}>
        <TextField
          label="Monthly rent"
          money
          value={draft.monthlyRent}
          error={errors.monthlyRent}
          shows="monthly_rent"
          onChange={(monthlyRent) => update({ monthlyRent })}
        />
        <SelectField
          label="Due on the"
          value={String(draft.rentDueDay)}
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
      </div>
      {midMonth && (
        <Toggle
          label="Prorate first month"
          on={draft.prorateFirstMonth}
          shows="PRORATED RENT_STARTS_LATER"
          onChange={(prorateFirstMonth) => update({ prorateFirstMonth })}
        >
          {draft.prorateFirstMonth
            ? prorated && money(prorated.amountCents)
            : firstRent && `First rent ${longDate(firstRent.date)}`}
        </Toggle>
      )}
      {last && (
        <Toggle
          label="Prorate last month"
          on={draft.prorateLastMonth}
          shows="PRORATED_END PRORATED_MOVE_OUT"
          onChange={(prorateLastMonth) => update({ prorateLastMonth })}
        >
          {last.cents > 0 && money(last.cents)}
        </Toggle>
      )}
      <TextField
        label="Security deposit"
        money
        value={draft.deposit}
        error={errors.deposit}
        shows="security_deposit"
        className={styles.half}
        note={
          Number(draft.heldDeposit) > 0 ? `${amountText(draft.heldDeposit)} already held` : undefined
        }
        onChange={(deposit) => update({ deposit })}
      />
      <LimitNote problem={limit('deposit')} update={update} />

      <h3 className={styles.groupTitle}>Fees</h3>
      <div className={styles.row}>
        <TextField {...fee('Late fee', 'lateFee')} shows="late_fee LATE_FEE" />
        <TextField
          label="Grace days"
          type="number"
          min={0}
          max={31}
          value={draft.graceDays < 0 ? '' : String(draft.graceDays)}
          error={errors.graceDays}
          shows="grace_period_days"
          onChange={(days) => update({ graceDays: days === '' ? -1 : Number(days) })}
        />
      </div>
      <LimitNote problem={limit('lateFee')} update={update} />
      <LimitNote problem={limit('graceDays')} update={update} />
      <div className={styles.row}>
        <TextField {...fee('Move-in fee', 'moveInFee')} shows="move_in_fee MOVE_IN_FEE" />
        <TextField
          {...fee('Returned payment', 'returnedPaymentFee')}
          shows="returned_payment_fee RETURNED_FEE"
        />
        <TextField {...fee('Key replacement', 'keyFee')} shows="key_fee KEY_FEE" />
      </div>

      <MoveInCharges draft={draft} today={today} />
    </>
  );
}
