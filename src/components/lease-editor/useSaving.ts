'use client';

import { useCallback, useRef, useState } from 'react';
import { saveLeaseDraftAction } from '@/app/(manager)/leases/new/actions';
import { useAutosave, type SaveOutcome } from '@/components/lease-document/useAutosave';
import type { DraftSnapshot } from '@/lib/lease-create/drafts';
import { STEP, type WizardDraft } from '@/lib/lease-create/types';
import { parseLeaseDate } from '@/lib/leases/core';
import type { Change } from './useWording';

/** Keeps the lease on the server while it is written. */
export function useSaving({
  draft,
  change,
  given,
  renewId,
}: {
  draft: WizardDraft;
  change: Change;
  /** The lease as the page was opened with it; a newer copy is never overwritten unasked. */
  given: { leaseId: string | null; savedAt: string | null };
  renewId: string | null;
}) {
  const id = useRef(given.leaseId);
  const savedAt = useRef(given.savedAt);
  const [leaseId, setLeaseId] = useState(given.leaseId);

  // A confirmed delete holds every write: a save after it would fail, one before it would be lost.
  const [deleting, setDeleting] = useState(false);
  const hold = useRef<{ released: Promise<void>; release: () => void } | null>(null);
  const onDeletePending = useCallback((pending: boolean) => {
    setDeleting(pending);
    if (pending && !hold.current) {
      let release = () => {};
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      hold.current = { released, release };
    } else if (!pending) {
      hold.current?.release();
      hold.current = null;
    }
  }, []);

  const save = useCallback(
    async (latest: WizardDraft): Promise<SaveOutcome<DraftSnapshot>> => {
      await hold.current?.released;
      const result = await saveLeaseDraftAction({
        leaseId: id.current,
        renewId,
        // Everything is on one page.
        step: STEP.review,
        furthestStep: STEP.review,
        draft: latest,
        basedOn: savedAt.current,
      });
      if ('conflict' in result) return result;
      if ('error' in result) return { error: result.error };
      savedAt.current = result.savedAt;
      if (!id.current) {
        id.current = result.leaseId;
        setLeaseId(result.leaseId);
        // Reloading the page picks up this lease instead of starting another.
        window.history.replaceState(
          null,
          '',
          `/leases/new?draft=${encodeURIComponent(result.leaseId)}`,
        );
      }
      return { ok: true };
    },
    [renewId],
  );

  const start = parseLeaseDate(draft.startDate);
  const end = parseLeaseDate(draft.endDate);
  const [opened] = useState(draft);
  // A lease is stored from its first valid dates on; until then there is nothing to save it as.
  const storable = leaseId !== null || (start !== null && end !== null && end >= start);
  const { status, error, conflict, flush, adopt, overwrite, dispute } = useAutosave<
    WizardDraft,
    DraftSnapshot
  >(storable ? draft : opened, save);

  return {
    leaseId,
    /** What the next request is about, also while the page still shows the last one's answer. */
    current: () => ({ leaseId: id.current, basedOn: savedAt.current }),
    status,
    error,
    conflict,
    storable,
    /** Only looked at. */
    untouched: !leaseId && draft === opened,
    deleting,
    onDeletePending,
    flush,
    dispute,
    takeTheirs(theirs: DraftSnapshot) {
      savedAt.current = theirs.savedAt;
      adopt(draft);
      change(() => theirs.draft);
    },
    keepMine(theirs: DraftSnapshot) {
      savedAt.current = theirs.savedAt;
      void overwrite();
    },
    /** Saves everything on the page. True once the lease is stored with all of it. */
    async store(): Promise<boolean> {
      if (!storable || !(await flush())) return false;
      return Boolean(id.current) || 'ok' in (await save(draft).catch(() => ({ error: '' })));
    },
  };
}
