'use client';

import type { KeyboardEvent } from 'react';
import { SelectField, TextField } from '@/components/lease-editor/controls';
import { fieldLabel } from '@/lib/lease-create/fields';
import { ordinal } from '@/lib/lease-create/format';
import { stateLaw, type LocalField } from '@/lib/lease-create/state-leases';
import { FEE_FIELDS, type ContentProblem } from '@/lib/lease-create/template-content';
import type { TemplateContent, TemplateFees } from '@/lib/lease-create/templates';
import type { Change } from './useWording';

const DAYS = Array.from({ length: 28 }, (_, index) => index + 1);
const DUE = 'rent_due_day';
const GRACE = 'grace_period_days';

/** Fields that a template has a usual answer to, though each lease can change it. */
export const isUsual = (key: string): boolean =>
  key === DUE || key === GRACE || FEE_FIELDS.some(([, , field]) => field === key);

/** The field whose control settles a problem with a usual term. */
export const usualField = (part: ContentProblem['part']): string =>
  FEE_FIELDS.find(([fee]) => fee === part)?.[2] ?? GRACE;

/** What each lease starts with, unless it says something else. */
export function UsualTerm({
  field,
  content,
  change,
  problems,
  autoFocus,
  onDone,
}: {
  field: string;
  content: TemplateContent;
  change: Change;
  problems: ContentProblem[];
  autoFocus?: boolean;
  /** Enter. */
  onDone?: () => void;
}) {
  const { defaultFees } = content;
  const set = (patch: Partial<TemplateFees>) =>
    change(
      (current) => ({ ...current, defaultFees: { ...current.defaultFees, ...patch } }),
      `usual:${field}`,
    );
  const error = (part: ContentProblem['part']) =>
    problems.find((problem) => problem.part === part)?.message;
  const keys = {
    autoFocus,
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === 'Enter') onDone?.();
    },
  };
  if (field === DUE)
    return (
      <SelectField
        label="Due on the"
        value={defaultFees.rentDueDay ?? 1}
        autoFocus={autoFocus}
        shows={field}
        onChange={(day) => set({ rentDueDay: Number(day) > 1 ? Number(day) : undefined })}
      >
        {DAYS.map((day) => (
          <option key={day} value={day}>
            {ordinal(day)}
          </option>
        ))}
      </SelectField>
    );
  if (field === GRACE)
    return (
      <TextField
        {...keys}
        label="Late after"
        kind="days"
        value={defaultFees.graceDays < 0 ? '' : String(defaultFees.graceDays)}
        error={error('graceDays')}
        shows={field}
        onChange={(days) => {
          const digits = days.replace(/\D/g, '').slice(0, 3);
          set({ graceDays: digits ? Number(digits) : -1 });
        }}
      />
    );
  const [fee, label] = FEE_FIELDS.find(([, , key]) => key === field)!;
  return (
    <TextField
      {...keys}
      label={label}
      kind="money"
      placeholder="None"
      value={defaultFees[fee] ?? ''}
      error={error(fee)}
      shows={field}
      onChange={(value) => set({ [fee]: value })}
    />
  );
}

/** What a value's box needs. Without a value it is asked on each lease. */
export const valueInput = (content: TemplateContent, key: string) => ({
  name: key,
  label: fieldLabel(key, content.labels),
  value: content.values[key] ?? '',
  placeholder: 'Asked on each lease',
  state: content.state,
  rule: stateLaw(content.state)?.rules[key as LocalField],
});
