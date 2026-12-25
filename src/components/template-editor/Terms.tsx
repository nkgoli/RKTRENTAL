'use client';

import { useId } from 'react';
import { ValueField } from '@/components/lease-document/ValueField';
import { Chip, Fold, SelectField, TextField, Toggle } from '@/components/lease-editor/controls';
import styles from '@/components/lease-editor/editor.module.css';
import look from '@/components/look/look.module.css';
import { useToast } from '@/components/ui';
import { statementsOf } from '@/lib/lease-create/conflicts';
import { LOCAL_RULE_KEYS } from '@/lib/lease-create/fields';
import { applyState } from '@/lib/lease-create/state-leases';
import {
  FEE_FIELDS,
  LIMITS,
  contentFields,
  isCharged,
  type ContentProblem,
} from '@/lib/lease-create/template-content';
import { readyIn, setValue, sharedFields } from '@/lib/lease-create/template-edits';
import type { TemplateContent } from '@/lib/lease-create/templates';
import { STATE_CODES, STATE_NAMES, stateName } from '@/lib/lease-create/us-states';
import type { Change, Wording } from './useWording';
import { UsualTerm, valueInput } from './values';
import own from './template.module.css';

type TermsProps = {
  content: TemplateContent;
  change: Change;
  problems: ContentProblem[];
  wording: Wording;
};

const CLAUSES: [string, string[]][] = [
  ['Parking', ['parking']],
  ['Utilities', ['utilities-tenant', 'utilities-landlord']],
  ['Quiet hours', ['quiet-hours']],
  ['Insurance', ['insurance']],
];
/** Each forbids something, so allowing it takes the clause out. */
const FORBIDDEN = [
  ['Smoking', 'smoke-free'],
  ['Subletting', 'subletting'],
] as const;

const showing = (slugs: readonly string[]) => slugs.map((slug) => `#${slug}`).join(' ');

/** What it is called, where it applies, and what every lease made from it starts with. */
export function Terms({ content, change, problems, wording }: TermsProps) {
  const id = useId();
  const toast = useToast();
  const { items, state, defaultFees } = content;
  const has = (slugs: readonly string[]) => slugs.some((slug) => readyIn(items, slug));
  const parts = { content, change, problems };
  // Where another clause has its own say, there is no yes or no to switch.
  const switches = FORBIDDEN.filter(([subject, slug]) => {
    const ready = readyIn(items, slug);
    return !items.some(
      (item) => item !== ready && statementsOf(item.title, item.body).has(subject),
    );
  });
  return (
    <>
      <section className={styles.sec} aria-labelledby={`${id}-template`}>
        <h2 id={`${id}-template`}>Template</h2>
        <div className={own.named}>
          <TextField
            label="Name"
            value={content.name}
            maxLength={LIMITS.name}
            placeholder="Untitled lease"
            error={problems.find(({ part }) => part === 'name')?.message}
            shows="name"
            onChange={(name) => change((current) => ({ ...current, name }), 'name')}
          />
          <SelectField
            label="State"
            value={state ?? ''}
            onChange={(code) => {
              change((current) => applyState(current, code || null, wording.freshId));
              if (code) toast.success(`${stateName(code)} rules applied`);
            }}
          >
            <option value="">Any state</option>
            {STATE_CODES.map((code) => (
              <option key={code} value={code}>
                {STATE_NAMES[code]}
              </option>
            ))}
          </SelectField>
        </div>
      </section>
      <section className={styles.sec} aria-labelledby={`${id}-usual`}>
        <h2 id={`${id}-usual`}>Usual terms</h2>
        <div className={own.usual}>
          <UsualTerm field="rent_due_day" {...parts} />
          <UsualTerm field="grace_period_days" {...parts} />
          <UsualTerm field="late_fee" {...parts} />
        </div>
      </section>
      <section className={styles.sec} aria-labelledby={`${id}-living`}>
        <h2 id={`${id}-living`}>Living here</h2>
        <Toggle
          label="Pets"
          on={Boolean(defaultFees.petsAllowed)}
          shows="PETS_ALLOWED NO_PETS"
          onChange={(on) =>
            change((current) => ({
              ...current,
              defaultFees: { ...current.defaultFees, petsAllowed: on || undefined },
            }))
          }
        />
        {switches.map(([label, slug]) => (
          <Toggle
            key={slug}
            label={label}
            on={!has([slug])}
            shows={showing([slug])}
            onChange={(on) => wording.put([slug], !on)}
          />
        ))}
      </section>
      <section className={styles.sec} aria-labelledby={`${id}-clauses`}>
        <h2 id={`${id}-clauses`}>Clauses</h2>
        <div className={look.chips}>
          {CLAUSES.map(([label, slugs]) => (
            <Chip
              key={label}
              on={has(slugs)}
              shows={showing(slugs)}
              onClick={() => wording.put(slugs, !has(slugs))}
            >
              {label}
            </Chip>
          ))}
          <Chip onClick={wording.addBlank}>Your own</Chip>
          <Chip
            onClick={(event) =>
              wording.pick({ kind: 'clause', section: null, anchor: event.currentTarget })
            }
          >
            More
          </Chip>
        </div>
      </section>
    </>
  );
}

/** Fees most leases do without. */
export function MoreFees(parts: Omit<TermsProps, 'wording'>) {
  const more = FEE_FIELDS.filter(([fee]) => fee !== 'lateFee');
  const { defaultFees } = parts.content;
  const charged = more.filter(([fee]) => isCharged(defaultFees[fee])).map(([, label]) => label);
  return (
    <Fold name="More fees" says={charged.join(', ') || 'None'}>
      {more.map(([fee, , field]) => (
        <UsualTerm key={fee} field={field} {...parts} />
      ))}
    </Fold>
  );
}

/** What the state decides, and the other values that come with the wording. */
export function Values({ content, change }: Pick<TermsProps, 'content' | 'change'>) {
  const used = sharedFields(contentFields(content));
  const local = LOCAL_RULE_KEYS.filter((key) => used.includes(key));
  const other = used.filter((key) => !LOCAL_RULE_KEYS.includes(key));
  const fill = (keys: string[]) =>
    keys.map((key) => (
      <div key={key} data-shows={key}>
        <ValueField
          {...valueInput(content, key)}
          onChange={(value) => change((current) => setValue(current, key, value), `value:${key}`)}
        />
      </div>
    ));
  return (
    <>
      {local.length > 0 && (
        <Fold name="Local rules" says={stateName(content.state) || 'Any state'}>
          {fill(local)}
        </Fold>
      )}
      {other.length > 0 && <Fold name="Other values">{fill(other)}</Fold>}
    </>
  );
}
