'use client';

import { useEffect, useMemo } from 'react';
import { Sheet, SheetSection, SignatureLines } from '@/components/lease-document/Sheet';
import { UNNAMED } from '@/components/lease-document/TemplateSheet';
import type { ChipLook } from '@/components/lease-document/wording-dom';
import ws from '@/components/lease-document/workspace.module.css';
import { Icon } from '@/components/shell/Icons';
import type { Conflict } from '@/lib/lease-create/conflicts';
import { fieldsIn } from '@/lib/lease-create/fields';
import { usualConditions } from '@/lib/lease-create/preview';
import type { ContentProblem } from '@/lib/lease-create/template-content';
import { readyIn } from '@/lib/lease-create/template-edits';
import {
  SECTIONS,
  SECTION_TITLES,
  type TemplateContent,
  type TemplateItem,
  type TemplateSection,
} from '@/lib/lease-create/templates';
import { Clause } from './Clause';
import type { Wording } from './useWording';
import styles from './template.module.css';

const ADD: Record<TemplateSection, string> = {
  CLAUSE: 'Add clause',
  RULE: 'Add rule',
  DISCLOSURE: 'Add disclosure',
};

/** Whether a control in use has a hand in this clause; `#slug` stands for the clause itself. */
const isAbout = (item: TemplateItem, at: ReadonlySet<string>): boolean =>
  at.has(item.includeWhen) ||
  [...at].some((token) =>
    token.startsWith('#')
      ? readyIn([item], token.slice(1)) !== undefined
      : item.body.includes(`{{${token}}}`),
  );

const messageFor = (problems: ContentProblem[], id: string, part: 'title' | 'body') =>
  problems.find((problem) => problem.itemId === id && problem.part === part)?.message;

/** The whole wording with every clause a lease can have, written where it stands. */
export function Paper({
  content,
  conflicts,
  problems,
  wording,
  read,
  at,
}: {
  content: TemplateContent;
  conflicts: Conflict[];
  problems: ContentProblem[];
  wording: Wording;
  read: (key: string) => ChipLook;
  /** What the control in use sets. */
  at: ReadonlySet<string>;
}) {
  const { clauses, on, pick } = wording;
  const { canvas, scrollTo, active, refFor } = clauses;
  const { items, defaultFees } = content;
  const conflictsOf = useMemo(() => {
    const map = new Map<string, Conflict[]>();
    for (const conflict of conflicts)
      for (const { itemId } of conflict.sides)
        if (itemId) map.set(itemId, [...(map.get(itemId) ?? []), conflict]);
    return map;
  }, [conflicts]);

  // Of two clauses that rule each other out, the one that goes into a lease as things are now.
  const usual = useMemo(() => usualConditions({ defaultFees }), [defaultFees]);
  const near = at.size ? items.filter((item) => isAbout(item, at)) : [];
  const about =
    near.find(({ includeWhen }) => includeWhen === 'ALWAYS' || usual.has(includeWhen)) ?? near[0];
  // Its values are marked; a clause without any is marked as a whole.
  const whole = about && !fieldsIn(about.body).some((key) => at.has(key)) ? about.id : null;
  const shown = about?.id;
  useEffect(() => {
    const desk = canvas.current;
    const clause = shown && desk?.querySelector(`[data-clause="${CSS.escape(shown)}"]`);
    if (!desk || !clause) return;
    const [around, own] = [desk.getBoundingClientRect(), clause.getBoundingClientRect()];
    if (own.top < around.top || own.bottom > around.bottom) scrollTo(shown, 'center');
  }, [at, shown, canvas, scrollTo]);

  return (
    <Sheet>
      {SECTIONS.map((section) => {
        const list = items.filter((item) => item.section === section);
        return (
          <SheetSection key={section} title={SECTION_TITLES[section]}>
            {list.map((item, index) => (
              <div key={item.id} className={styles.slot}>
                <button
                  type="button"
                  className={styles.insert}
                  tabIndex={-1}
                  aria-hidden="true"
                  title="Add clause here"
                  onClick={(event) =>
                    pick({
                      kind: 'clause',
                      section,
                      after: list[index - 1]?.id ?? null,
                      anchor: event.currentTarget,
                    })
                  }
                >
                  <span>
                    <Icon name="plus" />
                  </span>
                </button>
                <Clause
                  ref={refFor(item.id)}
                  item={item}
                  number={index + 1}
                  active={active === item.id}
                  marked={whole === item.id}
                  first={index === 0}
                  last={index === list.length - 1}
                  titleProblem={messageFor(problems, item.id, 'title')}
                  bodyProblem={messageFor(problems, item.id, 'body')}
                  conflicts={conflictsOf.get(item.id)}
                  chip={read}
                  on={on}
                />
              </div>
            ))}
            <button
              type="button"
              className={ws.add}
              data-add={section}
              onClick={(event) => pick({ kind: 'clause', section, anchor: event.currentTarget })}
            >
              <Icon name="plus" />
              {ADD[section]}
            </button>
          </SheetSection>
        );
      })}
      <SignatureLines signers={UNNAMED} />
    </Sheet>
  );
}
