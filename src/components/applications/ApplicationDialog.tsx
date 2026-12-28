'use client';

import { useCallback, useEffect, useState } from 'react';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import { homesToLetAction, saveApplicationAction } from '@/app/(manager)/leasing/actions';
import { Field, Select } from '@/components/ui';
import type { ApplicationEntry, ApplicationProblems } from '@/lib/applications/fields';
import type { HomesToLet } from '@/lib/applications/homes';
import { applicationsRedirectUrl } from '@/lib/screening/redirect';
import type { ScopeFilter } from '@/lib/workspace/scope';
import { useEntry } from '../look/useEntry';
import { load } from '../shell/go';
import { useAsked } from '../shell/section';
import { ApplicationFields } from './ApplicationFields';

/** As wide as the list was, around the home an application is for now. */
function follow(scope: ScopeFilter, homes: HomesToLet, home: string): ScopeFilter {
  const building = homes.find((one) => one.homes.some(({ id }) => id === home));
  if (!building) return scope;
  return {
    ...((scope.propertyId || scope.unitId) && { propertyId: building.id }),
    ...(scope.unitId && { unitId: home }),
  };
}

/** Enters an application that came on paper or by phone, or puts one right. */
export function ApplicationDialog({
  entry,
  scope,
  close,
}: {
  /** Null for a new one. */
  entry: ApplicationEntry | null;
  /** What the page shows the applications of. */
  scope: ScopeFilter;
  close: () => void;
}) {
  /** Undefined while they are on their way, null when they didn't come. */
  const [homes, setHomes] = useState<HomesToLet | null | undefined>();
  const kept = entry?.home;
  const [chosen, choose] = useState(kept?.id ?? '');
  useEffect(() => {
    let isOpen = true;
    const loaded = (found: HomesToLet | null) => {
      if (isOpen) setHomes(found);
    };
    homesToLetAction(kept?.id).then(loaded, () => loaded(null));
    return () => {
      isOpen = false;
    };
  }, [kept?.id]);

  // Where the page is about one home, it is that one.
  const here = homes?.filter(({ id }) => !scope.propertyId || id === scope.propertyId);
  const likely = here?.flatMap((building) => building.homes) ?? [];
  const home =
    chosen ||
    (likely.find(({ id }) => id === scope.unitId) ?? (likely.length === 1 ? likely[0] : null))
      ?.id ||
    '';
  const { save, ...form } = useEntry<ApplicationProblems, { saved: true; id: string }>({
    noun: 'application',
    id: entry?.id ?? null,
    onSave: saveApplicationAction,
    onSaved: (data, { id }) =>
      load(
        applicationsRedirectUrl(
          id,
          entry ? 'saved' : 'added',
          follow(scope, homes ?? [], String(data.get('home'))),
        ),
      ),
  });
  const { problems } = form;
  const option = ({ id, name }: { id: string; name: string }) => (
    <option key={id} value={id}>
      {name}
    </option>
  );
  return (
    <SaveDialog
      title={entry ? 'Edit application' : 'Add application'}
      verb={entry ? 'Save' : 'Add application'}
      entry={form}
      save={save}
      close={close}
    >
      <ApplicationFields entry={entry} problems={problems}>
        <Field
          label="Home"
          error={
            problems.home ??
            (homes === null ? 'The homes could not be loaded. Try again.' : undefined)
          }
        >
          <Select name="home" value={home} onChange={({ target }) => choose(target.value)} required>
            {!home && (
              <option value="" disabled>
                {homes === undefined
                  ? 'Loading…'
                  : homes?.length === 0
                    ? 'No homes'
                    : 'Choose a home'}
              </option>
            )}
            {kept && !homes && option(kept)}
            {homes?.map((building) =>
              building.homes.length > 1 ? (
                <optgroup key={building.id} label={building.name}>
                  {building.homes.map(option)}
                </optgroup>
              ) : (
                building.homes.map(option)
              ),
            )}
          </Select>
        </Field>
      </ApplicationFields>
    </SaveDialog>
  );
}

const ASKED = '#add-application';

/** Opened by links to `#add-application`. */
export function AddApplication({ scope }: { scope: ScopeFilter }) {
  const [open, setOpen] = useState(false);
  useAsked(
    ASKED,
    useCallback(() => setOpen(true), []),
  );
  const close = () => {
    setOpen(false);
    // The same link opens it again.
    const { pathname, search, hash } = window.location;
    if (hash === ASKED) window.history.replaceState(null, '', pathname + search);
  };
  return open ? <ApplicationDialog entry={null} scope={scope} close={close} /> : null;
}
