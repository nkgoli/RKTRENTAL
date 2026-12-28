'use client';

import { useState } from 'react';
import { removeReportAction, saveReportAction } from '@/app/(manager)/leasing/actions';
import { applicationsRedirectUrl } from '@/lib/screening/redirect';
import type { ScopeFilter } from '@/lib/workspace/scope';
import { EntryDialog } from '../returns/EntryDialog';
import { load } from '../shell/go';
import { Button } from '../ui';
import { ReportFields, type ReportFacts, type ReportProblems } from './ReportFields';

type Props = {
  application: string;
  facts: ReportFacts;
  /** The day of the one that was written down here last. It can be put right. */
  made: string | null;
  /** They have agreed to no report yet. */
  asks: boolean;
  /** What the page shows the applications of. */
  scope: ScopeFilter;
};

/** Writes down a screening report that was made outside the app. */
export function AddReport({ application, facts, made, asks, scope }: Props) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        {made ? 'Edit report' : 'Add report'}
      </Button>
      {open && (
        <EntryDialog<ReportProblems>
          noun="report"
          adding={{ verb: 'Save', done: 'saved', title: `Report on ${facts.name}` }}
          id={made && application}
          onSave={(_, data) => saveReportAction(application, data)}
          onRemove={async (id) => {
            const answer = await removeReportAction(id);
            if ('problems' in answer) return { message: answer.message };
          }}
          leave={(what) =>
            load(
              applicationsRedirectUrl(application, what === 'saved' ? 'report' : 'removed', scope),
            )
          }
          onClose={() => setOpen(false)}
        >
          {(problems) => <ReportFields {...{ facts, made, asks, problems }} />}
        </EntryDialog>
      )}
    </>
  );
}
