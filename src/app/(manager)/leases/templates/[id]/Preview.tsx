'use client';

import { useMemo } from 'react';
import { cx } from '@/components/ui';
import {
  Facts,
  Sheet,
  SignatureLines,
  TermsView,
} from '@/components/lease-document/Sheet';
import { FieldChip } from '@/components/lease-document/TemplateSheet';
import { fieldLabel } from '@/lib/lease-create/fields';
import {
  PREVIEW_CHOICES,
  PREVIEW_SWITCHES,
  conditionsUsed,
  sampleContext,
} from '@/lib/lease-create/preview';
import {
  CONDITION_LABELS,
  canMeet,
  resolveTerms,
  type IncludeWhen,
  type ResolvedTerm,
  type TemplateContent,
} from '@/lib/lease-create/templates';
import styles from './template-editor.module.css';

/** The lease as a tenant would read it, for a made-up home and tenant. */
export function usePreview(content: TemplateContent, on: ReadonlySet<IncludeWhen>) {
  return useMemo(() => {
    const context = sampleContext(on);
    const terms = resolveTerms({ ...content, id: 'preview', version: 0 }, context).filter(
      (term) => term.included,
    );
    return { terms, values: context.values ?? {} };
  }, [content, on]);
}

export function PreviewSheet({
  content,
  terms,
  values,
  on,
}: {
  content: TemplateContent;
  terms: ResolvedTerm[];
  values: Record<string, string>;
  on: ReadonlySet<IncludeWhen>;
}) {
  const monthly = on.has('MONTH_TO_MONTH');
  return (
    <Sheet>
      <Facts
        items={[
          ['Landlord', values.landlord_name],
          ['Tenant', values.tenant_names],
          ['Home', values.property_address],
          [
            'Term',
            monthly
              ? `Month to month from ${values.start_date}`
              : `${values.start_date} to ${values.end_date}`,
          ],
          ['Rent', `${values.monthly_rent} a month`],
          ['Deposit', on.has('SECURITY_DEPOSIT') ? values.security_deposit : ''],
        ]}
      />
      <TermsView
        terms={terms}
        blank={(key) => <FieldChip text={fieldLabel(key, content.labels)} tone="blank" />}
      />
      <SignatureLines
        signers={[
          ...values.tenant_names.split(' and ').map((name) => ({ name, role: 'Tenant' })),
          { name: values.landlord_name, role: 'Landlord' },
        ]}
      />
    </Sheet>
  );
}

/** Switches for the situations this lease has wording for. */
export function PreviewOptions({
  content,
  on,
  onChange,
}: {
  content: TemplateContent;
  on: ReadonlySet<IncludeWhen>;
  onChange: (on: Set<IncludeWhen>) => void;
}) {
  const used = conditionsUsed(content);
  const picked = PREVIEW_CHOICES.flatMap(({ options }) => options.filter((option) => on.has(option)));
  // Month to month has no end date, and a home without pets has no pet deposit.
  const possible = (condition: IncludeWhen, siblings: readonly IncludeWhen[] = []) =>
    used.has(condition) &&
    picked.every((other) => siblings.includes(other) || canMeet(other, condition));
  const choices = PREVIEW_CHOICES.filter(({ options }) =>
    options.some((option) => possible(option, options)),
  );
  const switches = PREVIEW_SWITCHES.filter((condition) => possible(condition));
  const set = (condition: IncludeWhen, holds: boolean, others: readonly IncludeWhen[]) => {
    const next = new Set(on);
    others.forEach((other) => next.delete(other));
    if (holds) next.add(condition);
    else next.delete(condition);
    onChange(next);
  };
  return (
    <div className={styles.panelInner}>
      <section className={styles.group}>
        <h2 className={styles.panelTitle}>Example lease</h2>
        {choices.map(({ label, options }) => (
          <div key={label} className={styles.choice} role="radiogroup" aria-label={label}>
            {options.map((option) => (
              <label key={option}>
                <input
                  type="radio"
                  name={`preview-${label}`}
                  checked={on.has(option)}
                  onChange={() => set(option, true, options)}
                />
                <span>{CONDITION_LABELS[option]}</span>
              </label>
            ))}
          </div>
        ))}
      </section>
      {switches.length > 0 && (
        <section className={styles.group}>
          {switches.map((condition) => {
            const checked = on.has(condition);
            return (
              <button
                key={condition}
                type="button"
                role="switch"
                aria-checked={checked}
                className={styles.switchRow}
                onClick={() =>
                  set(
                    condition,
                    !checked,
                    PREVIEW_SWITCHES.filter((other) => !canMeet(other, condition)),
                  )
                }
              >
                {CONDITION_LABELS[condition]}
                <span className={cx('switch', checked && 'on')} aria-hidden="true" />
              </button>
            );
          })}
        </section>
      )}
    </div>
  );
}
