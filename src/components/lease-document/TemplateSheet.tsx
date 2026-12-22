import { useMemo } from 'react';
import { fieldHue } from '@/components/art/hues';
import { fieldLabel, isLeaseField } from '@/lib/lease-create/fields';
import { conditionTag, type IncludeWhen, type TemplateContent } from '@/lib/lease-create/templates';
import { Sheet, TermsView } from './Sheet';
import type { ChipLook } from './wording-dom';
import styles from './document.module.css';

/** How a field reads inside a template: its name, or the value every lease shares. */
export const chipLook =
  (content: Pick<TemplateContent, 'values' | 'labels'>) =>
  (key: string): ChipLook => {
    const label = fieldLabel(key, content.labels);
    const hue = fieldHue(key);
    if (isLeaseField(key)) return { text: label, tone: 'lease', hue };
    const value = content.values[key]?.trim();
    return value ? { text: value, tone: 'value', hue } : { text: label, tone: 'blank', hue };
  };

/** A field shown in wording that is only being read. */
export const FieldChip = ({ text, tone, hue }: ChipLook) => (
  <span
    className={styles.chip}
    data-tone={tone}
    data-hue={hue}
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

/** A whole template to read, with its fields and the conditions its clauses depend on. */
export function TemplateSheet({ content }: { content: TemplateContent }) {
  const look = useMemo(() => chipLook(content), [content]);
  return (
    <Sheet>
      <TermsView
        terms={content.items}
        blank={(key) => <FieldChip {...look(key)} />}
        aside={(item) => <ConditionTag condition={item.includeWhen} />}
      />
    </Sheet>
  );
}
