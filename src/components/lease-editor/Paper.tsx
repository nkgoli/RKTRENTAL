'use client';

import { Fragment, useEffect, useMemo } from 'react';
import type { Conflict } from '@/lib/lease-create/conflicts';
import type { Agreement } from '@/lib/lease-create/agreement';
import type { LeaseSummary } from '@/lib/lease-create/lease-summary';
import { LeaseOpening } from '@/components/lease-document/LeaseSheet';
import { Sheet, SheetSection, SignatureLines } from '@/components/lease-document/Sheet';
import type { ChipLook } from '@/components/lease-document/wording-dom';
import doc from '@/components/lease-document/document.module.css';
import ws from '@/components/lease-document/workspace.module.css';
import { Icon } from '@/components/shell/Icons';
import { cx } from '@/components/ui/cx';
import { fieldsIn } from '@/lib/lease-create/fields';
import { isSlug } from '@/lib/lease-create/template-edits';
import {
  SECTIONS,
  SECTION_TITLES,
  type ResolvedTerm,
  type TemplateSection,
} from '@/lib/lease-create/templates';
import type { WizardDraft } from '@/lib/lease-create/types';
import { wholeDays } from '@/lib/properties/format';
import { Clause } from './Clause';
import type { Wording } from './useWording';
import styles from './editor.module.css';

const ADD: Record<TemplateSection, string> = {
  CLAUSE: 'Add clause',
  RULE: 'Add rule',
  DISCLOSURE: 'Add disclosure',
};

/** The opening lines that a control beside the paper sets. */
const SET_BY: Record<string, string> = {
  Landlord: 'landlord_name',
  Tenant: 'tenant_names',
  Term: 'start_date',
  'Other occupants': 'occupants',
};

/** Whether a clause has no title or no wording. */
export const isEmpty = (term: ResolvedTerm): boolean => !term.title.trim() || !term.source.trim();

/** Whether a control in use has a hand in this clause; `#slug` stands for the clause itself. */
const isAbout = (term: ResolvedTerm, at: ReadonlySet<string>): boolean =>
  at.has(term.includeWhen) ||
  [...at].some((token) =>
    token.startsWith('#') ? isSlug(term.id, token.slice(1)) : term.source.includes(`{{${token}}}`),
  );

/** The lease as it will be signed, written where it stands. */
export function Paper({
  draft,
  agreement,
  summary,
  signers,
  wording,
  read,
  at,
  tried,
  onValue,
}: {
  draft: WizardDraft;
  agreement: Agreement | null;
  summary: LeaseSummary;
  signers: { role: string; name: string }[];
  wording: Wording;
  read: (key: string) => ChipLook;
  /** What the control in use sets. */
  at: ReadonlySet<string>;
  /** Somebody asked to send it, so what is missing is pointed out. */
  tried: boolean;
  onValue: (token: string) => boolean;
}) {
  const { clauses, on, pick } = wording;
  const { canvas, scrollTo, active, refFor } = clauses;
  const included = useMemo(
    () => agreement?.terms.filter((term) => term.included) ?? [],
    [agreement],
  );
  const conflictsOf = useMemo(() => {
    const map = new Map<string, Conflict[]>();
    for (const conflict of agreement?.conflicts ?? [])
      for (const { itemId } of conflict.sides)
        if (itemId) map.set(itemId, [...(map.get(itemId) ?? []), conflict]);
    return map;
  }, [agreement]);

  const about = at.size ? included.find((term) => isAbout(term, at)) : undefined;
  // Its values are marked; a clause without any is marked as a whole.
  const whole = about && !fieldsIn(about.source).some((key) => at.has(key)) ? about.id : null;
  const shown = about?.id;
  useEffect(() => {
    const desk = canvas.current;
    const clause = shown && desk?.querySelector(`[data-clause="${CSS.escape(shown)}"]`);
    if (!desk || !clause) return;
    const [around, own] = [desk.getBoundingClientRect(), clause.getBoundingClientRect()];
    if (own.top < around.top || own.bottom > around.bottom) scrollTo(shown, 'center');
  }, [at, shown, canvas, scrollTo]);

  const fact = (key: string, text: string, blank = false) => (
    <button
      type="button"
      className={doc.chip}
      data-tone={blank ? 'blank' : 'lease'}
      data-at={at.has(key) || undefined}
      onClick={() => onValue(key)}
    >
      {wholeDays(text)}
    </button>
  );

  return (
    <div ref={canvas} className={cx(ws.desk, styles.desk)}>
      {agreement ? (
        <Sheet>
          <LeaseOpening
            summary={summary}
            gaps
            shown={(label, value) => {
              const key = SET_BY[label];
              if (!key) return value ? wholeDays(value) : label;
              if (label !== 'Term' || !value) return fact(key, value || label, !value);
              // The first day and the last one have a control each.
              return value
                .split(/(\w+ \d+, \d+)/)
                .map((text, index) => (
                  <Fragment key={index}>
                    {index % 2 ? fact(index === 1 ? key : 'end_date', text) : text}
                  </Fragment>
                ));
            }}
          />
          {SECTIONS.map((section) => (
            <SheetSection key={section} title={SECTION_TITLES[section]}>
              {included
                .filter((term) => term.section === section)
                .map((term, index) => (
                  <Clause
                    key={term.id}
                    ref={refFor(term.id)}
                    term={term}
                    added={Boolean(draft.termOverrides[term.id]?.section)}
                    number={index + 1}
                    active={active === term.id}
                    marked={whole === term.id}
                    titleProblem={tried && !term.title.trim() ? 'Add a title.' : undefined}
                    bodyProblem={tried && !term.source.trim() ? 'Add wording.' : undefined}
                    conflicts={conflictsOf.get(term.id)}
                    chip={read}
                    on={on}
                  />
                ))}
              <button
                type="button"
                className={ws.add}
                onClick={(event) => pick({ kind: 'clause', section, anchor: event.currentTarget })}
              >
                <Icon name="plus" />
                {ADD[section]}
              </button>
            </SheetSection>
          ))}
          <SignatureLines signers={signers} />
        </Sheet>
      ) : (
        <Sheet>
          <LeaseOpening summary={summary} gaps />
        </Sheet>
      )}
    </div>
  );
}
