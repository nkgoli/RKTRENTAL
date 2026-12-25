'use client';

import { useId } from 'react';
import look from '@/components/look/look.module.css';
import { cx } from '@/components/ui/cx';
import { dateText } from '@/lib/lease-create/format';
import { endOptionDates } from '@/lib/lease-create/validation';
import { SelectField, TextField, Toggle, type PartProps } from './controls';
import styles from './editor.module.css';

const NOTICE = [30, 60, 90];

/** When it starts, when it ends, and whether it goes on after that. */
export function Dates({
  draft,
  update,
  errors,
  sourceEnd,
  sourceMonthly,
}: PartProps & {
  /** The day the lease being renewed ends. */
  sourceEnd?: string;
  /** It goes from month to month instead. */
  sourceMonthly?: boolean;
}) {
  const id = useId();
  const { startDate, endDate, customEndDate, endOption, options, rentDueDay } = draft;
  const monthly = endOption === 'month-to-month';
  const goesOn = options.includes('auto-renew');
  const year = endOptionDates(startDate, rentDueDay).fullYear;
  const notice = [...new Set([...NOTICE, draft.renewalNoticeDays])].sort((a, b) => a - b);
  return (
    <section className={styles.sec} aria-labelledby={`${id}-title`}>
      <header className={cx(look.head, styles.head)}>
        <h2 id={`${id}-title`}>Dates</h2>
        {!monthly && year && endDate !== year && (
          <button
            type="button"
            className={look.text}
            onClick={() => update({ endOption: 'full-year' })}
          >
            1 year
          </button>
        )}
      </header>
      {sourceEnd && (
        <p className={styles.quiet}>
          {sourceMonthly
            ? 'The current lease is month to month'
            : `The current lease ends ${dateText(sourceEnd)}`}
        </p>
      )}
      <div className={look.two}>
        <TextField
          label="Starts"
          type="date"
          value={startDate}
          error={errors.startDate}
          shows="start_date"
          onChange={(date) => update({ startDate: date })}
        />
        {!monthly && (
          <TextField
            label="Ends"
            type="date"
            value={endOption === 'custom' ? customEndDate : endDate}
            error={errors.endDate}
            shows="end_date"
            onChange={(date) => update({ endOption: 'custom', customEndDate: date })}
          />
        )}
      </div>
      <Toggle
        label="Month to month"
        on={monthly}
        shows="FIXED_TERM MONTH_TO_MONTH"
        onChange={(on) =>
          update({ endOption: on ? 'month-to-month' : customEndDate ? 'custom' : 'full-year' })
        }
      />
      {!monthly && (
        <Toggle
          label="Continues after the end date"
          on={goesOn}
          shows="AUTO_RENEW NO_AUTO_RENEW"
          onChange={(on) =>
            update({
              options: [
                ...options.filter((option) => option !== 'auto-renew'),
                ...(on ? ['auto-renew'] : []),
              ],
            })
          }
        />
      )}
      {!monthly && goesOn && (
        <SelectField
          label="Notice to end it"
          value={draft.renewalNoticeDays}
          error={errors.renewalNoticeDays}
          shows="nonrenewal_notice_days"
          onChange={(days) => update({ renewalNoticeDays: Number(days) })}
        >
          {notice.map((days) => (
            <option key={days} value={days}>
              {days} days
            </option>
          ))}
        </SelectField>
      )}
    </section>
  );
}
