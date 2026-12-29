import type { ReactNode } from 'react';
import { Dots } from '@/components/ui/Dots';
import { fieldLabel, isLeaseField } from '@/lib/lease-create/fields';
import type { LeaseCharge, LeaseSummary } from '@/lib/lease-create/lease-summary';
import { wholeDays } from '@/lib/properties/format';
import {
  fieldValue,
  type ResolvedTerm,
  type TemplateDefinition,
  type TermsContext,
} from '@/lib/lease-create/templates';
import { Facts, Sheet, SheetSection, SignatureLines, TermsView } from './Sheet';
import { FieldChip } from './TemplateSheet';
import type { ChipLook } from './wording-dom';
import styles from './document.module.css';

/** How a field reads on a lease: its value, or its name while there is none. */
export const leaseLook =
  (
    template: Pick<TemplateDefinition, 'values' | 'labels'> | null,
    context: Pick<TermsContext, 'values'>,
  ) =>
  (key: string): ChipLook => {
    const value = fieldValue(key, context, template);
    if (!value) return { text: fieldLabel(key, template?.labels), tone: 'blank' };
    return { text: value, tone: isLeaseField(key) ? 'lease' : 'value' };
  };

export function ChargeTable({ rows, label }: { rows: LeaseCharge[]; label?: string }) {
  return (
    <table className={styles.charges} aria-label={label}>
      <tbody>
        {rows.map((row, index) => (
          <tr key={index} data-total={row.total || undefined}>
            <th scope="row">
              <Dots items={row.label} />
            </th>
            <td>{row.when}</td>
            <td>{row.amount}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Who, where, how long and how much, ahead of the wording. */
export function LeaseOpening({
  summary,
  gaps,
  shown = (label, value) => (value ? wholeDays(value) : <FieldChip text={label} tone="blank" />),
}: {
  summary: LeaseSummary;
  /** Shows what is still missing; a finished lease has nothing missing. */
  gaps?: boolean;
  /** How a value is shown, and one that is still missing. */
  shown?: (label: string, value: string) => ReactNode;
}) {
  return (
    <>
      <Facts
        items={summary.facts.map(({ label, value, needed }): [string, ReactNode] => [
          label,
          (value || (needed && gaps)) && shown(label, value),
        ])}
      />
      {summary.charges.length > 0 && (
        <SheetSection title="Rent and charges">
          <ChargeTable rows={summary.charges} label="Rent and charges" />
        </SheetSection>
      )}
    </>
  );
}

/** A lease as it reads right now, while it is being written or checked. */
export function LeaseSheet({
  summary,
  terms,
  look,
  shows,
  on,
  signers,
}: {
  summary: LeaseSummary;
  /** The clauses that apply. */
  terms: ResolvedTerm[];
  look: (key: string) => ChipLook;
  /** Fields to pick out inside the marked clause. */
  shows?: ReadonlySet<string>;
  /** The clause to mark. */
  on?: string | null;
  signers: { role: string; name: string }[];
}) {
  return (
    <Sheet>
      <LeaseOpening summary={summary} gaps />
      <TermsView
        terms={terms.map((term) => ({ ...term, body: term.source }))}
        on={on}
        blank={(key) => {
          const { text, tone } = look(key);
          if (tone === 'blank') return <FieldChip text={text} tone={tone} />;
          return shows?.has(key) ? <mark>{text}</mark> : text;
        }}
      />
      <SignatureLines signers={signers} />
    </Sheet>
  );
}
