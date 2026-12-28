'use client';

import { useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import { DeleteRow } from '@/components/look/DeleteRow';
import { useEntry } from '@/components/look/useEntry';
import { load } from '@/components/shell/go';
import { Button, Field, Select, useToast } from '@/components/ui';
import { listText } from '@/lib/lease-create/format';
import type { MergeChoice, MergeChoices } from '@/lib/tenants/merge';
import {
  deleteTenantAction,
  loadMergeChoicesAction,
  loadTenantRemovalAction,
  mergeTenantAction,
} from '../actions';
import { SIGN_AGAIN } from './LoginCard';

type Tenant = { id: string; name: string; returnTo: string };

/** At the end of a tenant's page: for somebody who was added by mistake, or twice. */
export function TenantActions({ id, name, returnTo }: Tenant) {
  const toast = useToast();
  const [choices, setChoices] = useState<MergeChoices | null>(null);
  const [busy, begin] = useTransition();
  const choose = () =>
    begin(async () => {
      if (busy) return;
      try {
        const found = await loadMergeChoicesAction(id);
        if (!found) toast.error('This tenant is gone. Reload the page.');
        else if (!found.others.length) toast.error('There is no other tenant.');
        else setChoices(found);
      } catch {
        toast.error('That did not work. Try again.');
      }
    });
  return (
    <DeleteRow
      noun="tenant"
      title={`Delete ${name}?`}
      find={() => loadTenantRemovalAction(id)}
      erase={(named) => deleteTenantAction(id, named)}
      kept={({ kept }) =>
        kept.length
          ? {
              title: `${name} can’t be deleted`,
              description: `They still have ${listText(kept)}, so they stay on record. If they were added twice, merge them instead.`,
            }
          : null
      }
      leave={() => load(returnTo)}
    >
      <Button size="sm" aria-busy={busy} onClick={choose}>
        Merge tenant
      </Button>
      {choices &&
        createPortal(
          <MergeDialog
            {...{ id, name, returnTo }}
            choices={choices}
            close={() => setChoices(null)}
          />,
          document.body,
        )}
    </DeleteRow>
  );
}

/** "Alex Rivera · Maple Court 4B · alex@example.com": two can have the same name. */
const Choice = ({ id, name, home, email, phone }: MergeChoice) => (
  <option value={id}>{[name, home, email ?? phone].filter(Boolean).join(' · ')}</option>
);

/** Makes one of somebody who was added twice. */
function MergeDialog({
  id,
  name,
  returnTo,
  choices: { login, others },
  close,
}: Tenant & { choices: MergeChoices; close: () => void }) {
  const [chosen, choose] = useState('');
  const { save, ...entry } = useEntry<{ into?: string }, { tenantId: string }>({
    noun: 'tenant',
    id,
    onSave: (_, data) => mergeTenantAction(id, data),
    onSaved: (_, { tenantId }) =>
      load(`/tenants/${tenantId}?${new URLSearchParams({ returnTo, notice: 'merged' })}`),
  });
  const into = others.find((one) => one.id === chosen);
  const [same, rest] = [others.filter((one) => one.same), others.filter((one) => !one.same)];
  const all = rest.map((one) => <Choice key={one.id} {...one} />);
  return (
    <SaveDialog
      title={`Merge ${name}`}
      description="Everything on record goes to the other tenant. This can’t be undone."
      size="sm"
      verb="Merge"
      entry={entry}
      save={save}
      close={close}
    >
      <Field
        label="Into"
        error={entry.problems.into}
        hint={
          [
            login && into?.login && `They sign in with ${into.login}. ${login} stops working.`,
            into?.signsAnew && SIGN_AGAIN,
          ]
            .filter(Boolean)
            .join(' ') || undefined
        }
      >
        <Select
          name="into"
          value={chosen}
          onChange={(event) => choose(event.target.value)}
          required
        >
          <option value="" disabled>
            Choose a tenant
          </option>
          {same.length ? (
            <>
              <optgroup label="Maybe the same person">
                {same.map((one) => (
                  <Choice key={one.id} {...one} />
                ))}
              </optgroup>
              {rest.length > 0 && <optgroup label="Everyone else">{all}</optgroup>}
            </>
          ) : (
            all
          )}
        </Select>
      </Field>
    </SaveDialog>
  );
}
