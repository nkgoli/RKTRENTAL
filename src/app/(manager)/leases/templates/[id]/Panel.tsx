'use client';

import { useId, useState } from 'react';
import { cx } from '@/components/ui';
import { Glyph } from '@/components/lease-builder/icons';
import { fieldLabel, knownField, type FieldGroup } from '@/lib/lease-create/fields';
import { LAW_CHECKED, stateLaw, type LocalField } from '@/lib/lease-create/state-leases';
import { FEE_FIELDS, type ContentProblem } from '@/lib/lease-create/template-content';
import type { TemplateProperty } from '@/lib/lease-create/template-service';
import type { TemplateContent, TemplateFees } from '@/lib/lease-create/templates';
import { STATE_CODES, STATE_NAMES, stateCode, type StateCode } from '@/lib/lease-create/us-states';
import { TabbedPanel } from '@/components/lease-document/TabbedPanel';
import { ValueField } from '@/components/lease-document/ValueField';
import ws from '@/components/lease-document/workspace.module.css';
import styles from './template-editor.module.css';

/** What an empty value means in a template. */
export const ASKED = 'Asked on each lease';

export type PanelTab = 'values' | 'fees' | 'properties';
const TABS: [PanelTab, string][] = [
  ['values', 'Values'],
  ['fees', 'Fees'],
  ['properties', 'Properties'],
];

export function Panel({
  tab,
  onTab,
  ...props
}: {
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
} & ValuesProps &
  FeesProps &
  PropertiesProps) {
  return (
    <div className={ws.panelInner}>
      <TabbedPanel label="Template settings" tabs={TABS} tab={tab} onTab={onTab}>
        {tab === 'values' && <Values {...props} />}
        {tab === 'fees' && <Fees {...props} />}
        {tab === 'properties' && <Properties {...props} />}
      </TabbedPanel>
    </div>
  );
}

type ValuesProps = {
  content: TemplateContent;
  /** Fields in the wording that the template, not each lease, fills in. */
  fields: string[];
  onState: (state: string | null) => void;
  onValue: (key: string, value: string) => void;
};

const GROUPS: { title: string; has: (group: FieldGroup | undefined) => boolean }[] = [
  { title: 'Local rules', has: (group) => group === 'Local rules' },
  { title: 'House rules', has: (group) => group === 'House rules' },
  {
    title: 'Details',
    has: (group) => group !== undefined && group !== 'Local rules' && group !== 'House rules',
  },
  { title: 'Your fields', has: (group) => group === undefined },
];

function Values({ content, fields, onState, onValue }: ValuesProps) {
  const id = useId();
  const law = stateLaw(content.state);
  return (
    <>
      <div className={ws.group}>
        <label className={ws.fieldLabel} htmlFor={`${id}-state`}>
          State
        </label>
        <span className={ws.selectWrap}>
          <select
            id={`${id}-state`}
            className={ws.control}
            value={content.state ?? ''}
            onChange={(event) => onState(event.target.value || null)}
          >
            <option value="">Any state</option>
            {STATE_CODES.map((code) => (
              <option key={code} value={code}>
                {STATE_NAMES[code]}
              </option>
            ))}
          </select>
          <Glyph name="chevron" />
        </span>
      </div>
      {GROUPS.map(({ title, has }) => {
        const keys = fields.filter((key) => has(knownField(key)?.group));
        if (!keys.length) return null;
        return (
          <section key={title} className={ws.group}>
            <h3>{title}</h3>
            {keys.map((key) => (
              <ValueField
                key={key}
                name={key}
                label={fieldLabel(key, content.labels)}
                value={content.values[key] ?? ''}
                placeholder={ASKED}
                onChange={(value) => onValue(key, value)}
                state={content.state}
                rule={law?.rules[key as LocalField]}
              />
            ))}
          </section>
        );
      })}
      {!fields.length && <p className={ws.panelEmpty}>No values in this wording</p>}
      <p className={ws.legalNote}>
        {content.state && law
          ? `${STATE_NAMES[content.state as StateCode]} rules checked ${LAW_CHECKED}. `
          : ''}
        Have a local attorney review your lease.
      </p>
    </>
  );
}

type FeesProps = {
  content: TemplateContent;
  problems: ContentProblem[];
  onFee: (patch: Partial<TemplateFees>, key: string) => void;
};

function Fees({ content, problems, onFee }: FeesProps) {
  const id = useId();
  const problem = (part: string) => problems.find((entry) => entry.part === part)?.message;
  const grace = problem('graceDays');
  return (
    <section className={ws.group}>
      <h3 className={ws.srOnly}>Default fees</h3>
      {FEE_FIELDS.map(([key, label]) => {
        const error = problem(key);
        return (
          <div className={styles.fee} key={key}>
            <label htmlFor={`${id}-${key}`}>{label}</label>
            <span className={ws.money}>
              <input
                id={`${id}-${key}`}
                className={ws.control}
                inputMode="decimal"
                value={content.defaultFees[key] ?? ''}
                placeholder="None"
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? `${id}-${key}-error` : undefined}
                onChange={(event) => onFee({ [key]: event.target.value }, key)}
              />
            </span>
            {error && (
              <p className={cx(ws.problem, styles.feeProblem)} id={`${id}-${key}-error`}>
                {error}
              </p>
            )}
          </div>
        );
      })}
      <div className={styles.fee}>
        <label htmlFor={`${id}-grace`}>Grace days</label>
        <input
          id={`${id}-grace`}
          className={ws.control}
          type="number"
          min={0}
          max={31}
          value={content.defaultFees.graceDays < 0 ? '' : content.defaultFees.graceDays}
          aria-invalid={grace ? true : undefined}
          aria-describedby={grace ? `${id}-grace-error` : undefined}
          onChange={(event) =>
            onFee(
              { graceDays: event.target.value === '' ? -1 : Number(event.target.value) },
              'graceDays',
            )
          }
        />
        {grace && (
          <p className={cx(ws.problem, styles.feeProblem)} id={`${id}-grace-error`}>
            {grace}
          </p>
        )}
      </div>
    </section>
  );
}

type PropertiesProps = {
  content: TemplateContent;
  templateId: string;
  properties: TemplateProperty[];
  /** Turned off until there is a published version to use. */
  canUse: boolean;
  onProperties: (ids: string[]) => void;
};

function Properties({ content, templateId, properties, canUse, onProperties }: PropertiesProps) {
  const [query, setQuery] = useState('');
  const chosen = properties.filter((property) => property.defaultLeaseTemplateId === templateId);
  const ids = new Set(chosen.map((property) => property.id));
  const inState = content.state
    ? properties.filter((property) => stateCode(property.state) === content.state)
    : properties;
  const shown = [
    ...inState,
    ...properties.filter((property) => !inState.includes(property)),
  ].filter((property) => property.name.toLowerCase().includes(query.trim().toLowerCase()));
  const all = inState.length > 0 && inState.every((property) => ids.has(property.id));
  if (!properties.length) return <p className={ws.panelEmpty}>No properties yet</p>;
  return (
    <section className={ws.group}>
      <div className={styles.propertyHead}>
        <h3>Default lease for</h3>
        <button
          type="button"
          className={ws.textButton}
          disabled={!canUse}
          onClick={() =>
            onProperties(
              all
                ? chosen.filter((property) => !inState.includes(property)).map(({ id }) => id)
                : [...new Set([...ids, ...inState.map(({ id }) => id)])],
            )
          }
        >
          {all ? 'Clear' : 'Select all'}
        </button>
      </div>
      {properties.length > 8 && (
        <input
          type="search"
          className={ws.control}
          value={query}
          aria-label="Search properties"
          placeholder="Search"
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      <ul className={styles.propertyList}>
        {shown.map((property) => (
          <li key={property.id}>
            <label>
              <input
                type="checkbox"
                checked={ids.has(property.id)}
                disabled={!canUse}
                onChange={(event) =>
                  onProperties(
                    event.target.checked
                      ? [...ids, property.id]
                      : [...ids].filter((id) => id !== property.id),
                  )
                }
              />
              <span>{property.name}</span>
              <small>{stateCode(property.state) ?? property.state}</small>
            </label>
          </li>
        ))}
      </ul>
      {!canUse && <p className={ws.panelEmpty}>Publish this lease to use it</p>}
    </section>
  );
}
