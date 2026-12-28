'use client';

import { useCallback, useState } from 'react';
import { SaveDialog } from '@/app/(manager)/leases/SaveDialog';
import { saveApplicationAction } from '@/app/(manager)/leasing/actions';
import type { ApplicationEntry, ApplicationProblems } from '@/lib/applications/fields';
import type { HomesToLet } from '@/lib/applications/homes';
import { applicationsRedirectUrl } from '@/lib/screening/redirect';
import type { ScopeFilter } from '@/lib/workspace/scope';
import { useEntry } from '../look/useEntry';
import { load } from '../shell/go';
import { useAsked } from '../shell/section';
import { ApplicationFields } from './ApplicationFields';
import { HomeField, useHomesToLet } from './HomeField';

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
  const kept = entry?.home;
  const homes = useHomesToLet(kept?.id);
  const [chosen, choose] = useState(kept?.id ?? '');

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
  return (
    <SaveDialog
      title={entry ? 'Edit application' : 'Add application'}
      verb={entry ? 'Save' : 'Add application'}
      entry={form}
      save={save}
      close={close}
    >
      <ApplicationFields entry={entry} problems={problems}>
        <HomeField homes={homes} kept={kept} home={home} choose={choose} problem={problems.home} />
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
