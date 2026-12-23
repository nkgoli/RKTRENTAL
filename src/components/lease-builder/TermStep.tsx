'use client';

import { dateText } from '@/lib/lease-create/format';
import type { EndDateOption } from '@/lib/lease-create/types';
import { Choice, TextField, type StepProps } from './controls';
import styles from './lease-builder.module.css';

const LENGTHS = [
  ['full-year', '1 year'],
  ['month-to-month', 'Month to month'],
  ['custom', 'Custom'],
] as const satisfies readonly (readonly [EndDateOption, string])[];
const NOTICE = [30, 60, 90];

export function TermStep({
  draft,
  update,
  errors,
  sourceEnd,
  sourceMonthly,
}: StepProps & {
  /** The day the lease being renewed ends. */
  sourceEnd?: string;
  /** It goes from month to month instead. */
  sourceMonthly?: boolean;
}) {
  const { endOption, options, renewalNoticeDays } = draft;
  const renews = options.includes('auto-renew');
  const notice = [...new Set([...NOTICE, renewalNoticeDays])].sort((a, b) => a - b);
  return (
    <>
      {sourceEnd && (
        <p className={styles.fact}>
          <span>{sourceMonthly ? 'Current lease' : 'Current lease ends'}</span>{' '}
          {sourceMonthly ? 'Month to month' : dateText(sourceEnd)}
        </p>
      )}
      <TextField
        label="Start date"
        type="date"
        value={draft.startDate}
        error={errors.startDate}
        shows="start_date"
        className={styles.half}
        onChange={(startDate) => update({ startDate })}
      />
      <Choice
        label="Length"
        options={LENGTHS}
        value={endOption}
        shows="end_date FIXED_TERM MONTH_TO_MONTH"
        onChange={(option) =>
          update({
            endOption: option,
            // Starts from the date that was worked out, ready to change.
            ...(option === 'custom' && !draft.customEndDate
              ? { customEndDate: draft.endDate }
              : {}),
          })
        }
      />
      {endOption === 'custom' ? (
        <TextField
          label="End date"
          type="date"
          value={draft.customEndDate}
          error={errors.endDate}
          shows="end_date"
          className={styles.half}
          onChange={(customEndDate) => update({ customEndDate })}
        />
      ) : (
        endOption === 'full-year' &&
        draft.endDate && (
          <p className={styles.fact} aria-live="polite">
            <span>Ends</span>{' '}
            {dateText(draft.endDate)}
          </p>
        )
      )}
      {endOption !== 'month-to-month' && (
        <>
          <Choice
            label="After the end date"
            options={[
              ['renew', 'Continue month to month'],
              ['end', 'End'],
            ]}
            value={renews ? 'renew' : 'end'}
            shows="AUTO_RENEW NO_AUTO_RENEW"
            onChange={(choice) =>
              update({
                options: [
                  ...options.filter((option) => option !== 'auto-renew'),
                  ...(choice === 'renew' ? ['auto-renew'] : []),
                ],
              })
            }
          />
          {renews && (
            <Choice
              label="Notice to end"
              options={notice.map((days) => [String(days), `${days} days`] as const)}
              value={String(renewalNoticeDays)}
              shows="nonrenewal_notice_days"
              onChange={(days) => update({ renewalNoticeDays: Number(days) })}
            />
          )}
        </>
      )}
    </>
  );
}
