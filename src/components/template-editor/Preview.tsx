'use client';

import { useMemo, useState } from 'react';
import { Facts, Sheet, SignatureLines, TermsView } from '@/components/lease-document/Sheet';
import { FieldChip } from '@/components/lease-document/TemplateSheet';
import { Toggle } from '@/components/lease-editor/controls';
import styles from '@/components/lease-editor/editor.module.css';
import look from '@/components/look/look.module.css';
import { cx } from '@/components/ui/cx';
import { fieldLabel } from '@/lib/lease-create/fields';
import {
  PREVIEW_CHOICES,
  PREVIEW_SWITCHES,
  conditionsUsed,
  sampleContext,
  usualConditions,
} from '@/lib/lease-create/preview';
import {
  CONDITION_LABELS,
  canMeet,
  resolveTerms,
  type IncludeWhen,
  type TemplateContent,
} from '@/lib/lease-create/templates';

/** The lease as a tenant would read it, for a made-up home and tenant. */
export function usePreview(content: TemplateContent) {
  const { defaultFees } = content;
  const usual = useMemo(() => usualConditions({ defaultFees }), [defaultFees]);
  const [picked, setPicked] = useState({ usual, on: usual });
  // New usual terms make another example.
  const on: ReadonlySet<IncludeWhen> = picked.usual === usual ? picked.on : usual;
  const example = useMemo(() => {
    const context = sampleContext(on, defaultFees);
    const terms = resolveTerms({ ...content, id: 'preview', version: 0 }, context).filter(
      (term) => term.included,
    );
    return { terms, values: context.values ?? {} };
  }, [content, defaultFees, on]);
  return { ...example, on, set: (next: Set<IncludeWhen>) => setPicked({ usual, on: next }) };
}
type Preview = ReturnType<typeof usePreview>;

export function PreviewSheet({
  content,
  preview: { terms, values, on },
}: {
  content: TemplateContent;
  preview: Preview;
}) {
  return (
    <Sheet>
      <Facts
        items={[
          ['Landlord', values.landlord_name],
          ['Tenant', values.tenant_names],
          ['Home', values.property_address],
          [
            'Term',
            on.has('MONTH_TO_MONTH')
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
  preview: { on, set: onChange },
}: {
  content: TemplateContent;
  preview: Preview;
}) {
  const used = conditionsUsed(content);
  const picked = PREVIEW_CHOICES.flatMap(({ options }) =>
    options.filter((option) => on.has(option)),
  );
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
    <>
      <section className={styles.sec} aria-label="Example lease">
        <h2>Example lease</h2>
        {choices.map(({ label, options }) => (
          <div key={label} className={cx(look.seg, look.wide)} role="radiogroup" aria-label={label}>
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
        <section className={styles.sec} aria-label="Also in it">
          {switches.map((condition) => (
            <Toggle
              key={condition}
              label={CONDITION_LABELS[condition]}
              on={on.has(condition)}
              onChange={(holds) =>
                set(
                  condition,
                  holds,
                  PREVIEW_SWITCHES.filter((other) => !canMeet(other, condition)),
                )
              }
            />
          ))}
        </section>
      )}
    </>
  );
}
