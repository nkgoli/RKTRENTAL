'use client';

import { useId, useState, type FormEvent } from 'react';
import {
  addStateTemplateAction,
  saveTemplateFromDraftAction,
} from '@/app/(manager)/leases/new/actions';
import ws from '@/components/lease-document/workspace.module.css';
import look from '@/components/look/look.module.css';
import { Dialog, useToast } from '@/components/ui';
import { chooseTemplate } from '@/lib/lease-create/lease-edits';
import { LAW_CHECKED } from '@/lib/lease-create/state-leases';
import { LIMITS } from '@/lib/lease-create/template-content';
import type { TemplateDefinition } from '@/lib/lease-create/templates';
import type { WizardDraft } from '@/lib/lease-create/types';
import { stateCode, stateName } from '@/lib/lease-create/us-states';
import { Fold, SelectField, TextField } from './controls';
import type { Change } from './useWording';

/** Whose wording the lease starts from. */
export function Template({
  draft,
  change,
  templates: given,
}: {
  draft: WizardDraft;
  change: Change;
  templates: TemplateDefinition[];
}) {
  const toast = useToast();
  const [templates, setTemplates] = useState(given);
  const [adding, setAdding] = useState(false);
  const { template: current } = draft;
  const listed = templates.find((entry) => entry.id === current?.id);
  const state = stateCode(draft.propertyState);
  const foreign = state !== null && stateCode(current?.state) !== state;
  const local = foreign && templates.find((entry) => stateCode(entry.state) === state);

  function apply(template: TemplateDefinition) {
    const before = draft;
    change((now) => chooseTemplate(now, template));
    toast.push({
      tone: 'info',
      message: `${template.name} applied`,
      action: { label: 'Undo', onClick: () => change(() => before) },
    });
  }

  /** The state's own lease, added to the templates first when it isn't among them. */
  async function applyLocal() {
    if (local) return apply(local);
    if (!state) return;
    setAdding(true);
    const result = await addStateTemplateAction(state).catch(() => ({
      error: 'The template could not be added.',
    }));
    setAdding(false);
    if ('error' in result) return toast.error(result.error);
    setTemplates((list) => [...list, result.template]);
    apply(result.template);
  }

  return (
    <Fold name="Template" says={current?.name ?? 'None'}>
      <SelectField
        label="Name"
        value={current?.id ?? ''}
        shows="template"
        onChange={(id) => {
          const picked = templates.find((entry) => entry.id === id);
          if (picked) apply(picked);
        }}
      >
        {!current && <option value="">Choose a template</option>}
        {current && !listed && <option value={current.id}>{current.name}</option>}
        {templates.map((entry) => (
          <option key={entry.id} value={entry.id}>
            {entry.name}
          </option>
        ))}
      </SelectField>
      {current && listed && listed.version > current.version && (
        <div>
          <button type="button" className={look.text} onClick={() => apply(listed)}>
            Use version {listed.version}
          </button>
        </div>
      )}
      {foreign && (
        <div>
          <button
            type="button"
            className={look.text}
            disabled={adding}
            onClick={() => void applyLocal()}
          >
            Use {local ? local.name : `${stateName(state)} lease`}
          </button>
        </div>
      )}
      <p className={ws.legalNote}>
        {state && `${stateName(state)} rules checked ${LAW_CHECKED}. `}
        Have a local attorney review your lease.
      </p>
    </Fold>
  );
}

/** Keeps this lease's wording for the next one. */
export function SaveAsTemplate({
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
        <button type="submit" form={id} className="btn btn-primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save'}
        </button>
      }
    >
      <form id={id} onSubmit={(event) => void save(event)} noValidate>
        <TextField
          label="Name"
          value={name}
          maxLength={LIMITS.name}
          error={error}
          onChange={(value) => {
            setName(value);
            setError('');
          }}
        />
      </form>
    </Dialog>
  );
}
