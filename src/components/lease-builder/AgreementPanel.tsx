'use client';

import { useId, useState, type FormEvent } from 'react';
import { saveTemplateFromDraftAction } from '@/app/(manager)/leases/new/actions';
import { GROUP_HUES, type Hue } from '@/components/art/hues';
import { Dialog, useToast } from '@/components/ui';
import { ValueField } from '@/components/lease-document/ValueField';
import ws from '@/components/lease-document/workspace.module.css';
import type { Agreement } from '@/lib/lease-create/agreement';
import {
  LOCAL_RULE_KEYS,
  fieldLabel,
  fieldsIn,
  isLeaseField,
  knownField,
  type FieldGroup,
} from '@/lib/lease-create/fields';
import { LAW_CHECKED, stateLaw, type LocalField } from '@/lib/lease-create/state-leases';
import { LIMITS } from '@/lib/lease-create/template-content';
import type { TemplateDefinition } from '@/lib/lease-create/templates';
import { WIZARD_STEPS, type WizardDraft } from '@/lib/lease-create/types';
import { stateCode, stateName, type StateCode } from '@/lib/lease-create/us-states';
import { VALUE_SOURCES, typedValue, withLeaseValue } from '@/lib/lease-create/value-sources';
import { Glyph } from './icons';
import styles from './lease-builder.module.css';

/** Everything an input needs to change one of the lease's values where it is read. */
export function valueInput(draft: WizardDraft, key: string) {
  const usual = draft.template?.values?.[key]?.trim() ?? '';
  const own = isLeaseField(key);
  return {
    name: key,
    label: fieldLabel(key, draft.template?.labels),
    value: own ? typedValue(draft, key) : (draft.placeholderValues[key] ?? usual),
    money: VALUE_SOURCES[key]?.money,
    placeholder: usual,
    state: draft.propertyState,
    rule: stateLaw(draft.propertyState)?.rules[key as LocalField],
  };
}

/** Where a value that cannot be typed in place is set. */
export const stepFor = (draft: WizardDraft, key: string): number | null =>
  withLeaseValue(draft, key, '') ? null : (VALUE_SOURCES[key]?.step ?? null);

/** How the values a template shares are grouped beside its wording. */
export const VALUE_GROUPS: {
  title: string;
  hue: Hue;
  has: (group: FieldGroup | undefined) => boolean;
}[] = [
  { title: 'Local rules', hue: GROUP_HUES['Local rules'], has: (group) => group === 'Local rules' },
  { title: 'House rules', hue: GROUP_HUES['House rules'], has: (group) => group === 'House rules' },
  {
    title: 'Details',
    hue: GROUP_HUES.Home,
    has: (group) => group !== undefined && group !== 'Local rules' && group !== 'House rules',
  },
  { title: 'Your fields', hue: 'blue', has: (group) => group === undefined },
];

export function AgreementPanel({
  draft,
  agreement,
  templates,
  onValue,
  onTemplate,
  onState,
  onReset,
  onGo,
}: {
  draft: WizardDraft;
  agreement: Agreement | null;
  templates: TemplateDefinition[];
  onValue: (key: string, value: string) => void;
  onTemplate: (template: TemplateDefinition) => void;
  /** Adds the state's own lease to the templates and uses it. */
  onState: (state: StateCode) => Promise<void>;
  /** Takes every change to the wording back. */
  onReset: () => void;
  onGo: (step: number) => void;
}) {
  const id = useId();
  const [adding, setAdding] = useState(false);
  const [naming, setNaming] = useState(false);
  const { template: current, propertyState } = draft;
  const blanks = agreement?.blanks ?? [];

  const used = [
    ...new Set(
      (agreement?.terms ?? [])
        .filter((term) => term.included)
        .flatMap((term) => fieldsIn(term.source)),
    ),
  ].filter((key) => !isLeaseField(key));
  // Local rules read in one order whatever the wording's order is.
  const shared = [
    ...LOCAL_RULE_KEYS.filter((key) => used.includes(key)),
    ...used.filter((key) => !LOCAL_RULE_KEYS.includes(key)),
  ];
  // What was blank stays on top while it is filled in, so the input never moves under the caret.
  const [asked, setAsked] = useState(blanks);
  const more = blanks.filter((key) => !asked.includes(key) && !shared.includes(key));
  if (more.length) setAsked([...asked, ...more]);

  const listed = templates.find((entry) => entry.id === current?.id);
  const state = stateCode(propertyState);
  const foreign = state && stateCode(current?.state) !== state;
  const local = foreign && templates.find((entry) => stateCode(entry.state) === state);

  const field = (key: string) => {
    const step = stepFor(draft, key);
    return (
      <div key={key} className={styles.panelValue} data-blank={blanks.includes(key) || undefined}>
        {step === null ? (
          <ValueField {...valueInput(draft, key)} onChange={(value) => onValue(key, value)} />
        ) : (
          <p className={styles.panelLink}>
            <span>{fieldLabel(key, current?.labels)}</span>
            <button type="button" className={ws.textButton} onClick={() => onGo(step)}>
              {WIZARD_STEPS[step]}
              <Glyph name="next" />
            </button>
          </p>
        )}
      </div>
    );
  };

  return (
    <div className={ws.panelInner}>
      <div className={ws.group}>
        <label className={ws.fieldLabel} htmlFor={`${id}template`}>
          Template
        </label>
        <span className={ws.selectWrap}>
          <select
            id={`${id}template`}
            className={ws.control}
            value={current?.id ?? ''}
            onChange={(event) => {
              const picked = templates.find((entry) => entry.id === event.target.value);
              if (picked) onTemplate(picked);
            }}
          >
            {!current && <option value="">Choose a template</option>}
            {current && !listed && <option value={current.id}>{current.name}</option>}
            {templates.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
          <Glyph name="chevron" />
        </span>
        <div className={styles.panelActions}>
          {listed && current && listed.version > current.version && (
            <button type="button" className={ws.textButton} onClick={() => onTemplate(listed)}>
              Use version {listed.version}
            </button>
          )}
          {foreign && (
            <button
              type="button"
              className={ws.textButton}
              disabled={adding}
              onClick={async () => {
                if (local) return onTemplate(local);
                setAdding(true);
                await onState(state).finally(() => setAdding(false));
              }}
            >
              Use {local ? local.name : `${stateName(state)} lease`}
            </button>
          )}
          {Object.keys(draft.termOverrides).length > 0 && (
            <>
              <button type="button" className={ws.textButton} onClick={() => setNaming(true)}>
                Save as template
              </button>
              <button type="button" className={ws.textButton} onClick={onReset}>
                Reset to template
              </button>
            </>
          )}
        </div>
      </div>
      {asked.length > 0 && (
        <section className={ws.group}>
          <h3>To fill in</h3>
          {asked.map(field)}
        </section>
      )}
      {VALUE_GROUPS.map(({ title, hue, has }) => {
        const keys = shared.filter((key) => !asked.includes(key) && has(knownField(key)?.group));
        return (
          keys.length > 0 && (
            <section key={title} className={ws.group}>
              <h3 data-hue={hue}>{title}</h3>
              {keys.map(field)}
            </section>
          )
        );
      })}
      <p className={ws.legalNote}>
        {state && `${stateName(state)} rules checked ${LAW_CHECKED}. `}
        Have a local attorney review your lease.
      </p>
      <SaveAsTemplate open={naming} onClose={() => setNaming(false)} draft={draft} />
    </div>
  );
}

function SaveAsTemplate({
  open,
  onClose,
  draft,
}: {
  open: boolean;
  onClose: () => void;
  draft: WizardDraft;
}) {
  const id = useId();
  const toast = useToast();
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return setError('Enter a name.');
    setBusy(true);
    const result = await saveTemplateFromDraftAction({ name, draft }).catch(() => ({
      error: 'The template could not be saved.',
    }));
    setBusy(false);
    if ('error' in result) return setError(result.error);
    toast.success(`${result.template.name} saved`, {
      label: 'Open',
      href: `/leases/templates/${encodeURIComponent(result.template.id)}`,
    });
    setName('');
    onClose();
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Save as template"
      size="sm"
      footer={
        <button type="submit" form={`${id}form`} className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      }
    >
      <form id={`${id}form`} onSubmit={(event) => void save(event)} noValidate>
        <label className={ws.fieldLabel} htmlFor={`${id}name`}>
          Name
        </label>
        <input
          id={`${id}name`}
          className={ws.control}
          value={name}
          maxLength={LIMITS.name}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? `${id}error` : undefined}
          onChange={(event) => {
            setName(event.target.value);
            setError('');
          }}
        />
        {error && (
          <p className={ws.problem} id={`${id}error`}>
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
