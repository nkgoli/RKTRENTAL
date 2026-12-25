import { useMemo } from 'react';
import { fieldLabel, isLeaseField } from '@/lib/lease-create/fields';
import { usualValues } from '@/lib/lease-create/template-content';
import { conditionTag, type IncludeWhen, type TemplateContent } from '@/lib/lease-create/templates';
import { Sheet, SignatureLines, TermsView } from './Sheet';
import type { ChipLook } from './wording-dom';
import styles from './document.module.css';

/**
 * How a field reads inside a template: the value its leases share, or its name where each lease has
 * its own.
 */
export function chipLook({
  values,
  labels,
  defaultFees,
}: Pick<TemplateContent, 'values' | 'labels' | 'defaultFees'>): (key: string) => ChipLook {
  const usual = usualValues(defaultFees);
  return (key) => {
    if (key in usual) return { text: usual[key], tone: 'lease' };
    const value = !isLeaseField(key) && values[key]?.trim();
    return value
      ? { text: value, tone: 'value' }
      : { text: fieldLabel(key, labels), tone: 'blank' };
  };
}

/** A field shown in wording that is only being read. */
export const FieldChip = ({ text, tone }: ChipLook) => (
  <span
    className={styles.chip}
    data-tone={tone}
    data-static=""
    data-long={text.length > 32 ? '' : undefined}
  >
    {text}
  </span>
);

export function ConditionTag({ condition }: { condition: IncludeWhen }) {
  const tag = conditionTag(condition);
  return tag && <span className={styles.when}>{tag}</span>;
}

/** Nobody in particular signs a template. */
export const UNNAMED = [
  { role: 'Landlord', name: '' },
  { role: 'Tenant', name: '' },
];

/** A whole template to read, with its fields and the conditions its clauses depend on. */
export function TemplateSheet({ content, small }: { content: TemplateContent; small?: boolean }) {
  const look = useMemo(() => chipLook(content), [content]);
  return (
    <Sheet small={small}>
      <TermsView
        terms={content.items}
        blank={(key) => <FieldChip {...look(key)} />}
        aside={(item) => <ConditionTag condition={item.includeWhen} />}
      />
      <SignatureLines signers={UNNAMED} />
    </Sheet>
  );
}
