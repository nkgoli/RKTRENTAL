'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  chooseAction,
  deleteApplicationAction,
  loadApplicationRemovalAction,
  reopenAction,
  withdrawAction,
  type Refused,
} from '@/app/(manager)/leasing/actions';
import type { ApplicationEntry } from '@/lib/applications/fields';
import { OPEN, type ApplicationStatus } from '@/lib/screening/policy';
import { applicationsRedirectUrl } from '@/lib/screening/redirect';
import type { ScopeFilter } from '@/lib/workspace/scope';
import { useDeletion } from '../look/DeleteRow';
import { Question } from '../look/Question';
import type { Ending } from '../look/useEntry';
import { load } from '../shell/go';
import { RowMenu } from '../ui';
import { ApplicationDialog } from './ApplicationDialog';

type Turn = {
  label: string;
  title: string;
  /** What else has to be known about it. */
  says: string;
  /** What the page says once it is done. */
  notice: string;
  run: (id: string) => Promise<{ saved: true } | Refused>;
};

/** What the office can do about an application by hand. Nobody is emailed about any of it. */
export function ApplicationMenu({
  entry,
  status,
  isTenant,
  told,
  scope,
  className,
}: {
  entry: ApplicationEntry;
  status: ApplicationStatus;
  /** A tenant was made of them. */
  isTenant: boolean;
  /** They were emailed that they were declined. */
  told: boolean;
  scope: ScopeFilter;
  className?: string;
}) {
  const { id, name } = entry;
  const [editing, setEditing] = useState(false);
  const [turn, setTurn] = useState<Turn | null>(null);
  const deletion = useDeletion({
    noun: 'application',
    title: `Delete ${name}’s application?`,
    find: () => loadApplicationRemovalAction(id),
    erase: (named) => deleteApplicationAction(id, named),
    kept: ({ kept }) =>
      kept && {
        title: `${name}’s application can’t be deleted`,
        description:
          kept === 'letter'
            ? 'They were emailed that they were declined, so it stays on record.'
            : 'It is linked to a tenant. Undo the approval first.',
      },
    leave: () => load(applicationsRedirectUrl(null, 'deleted', scope)),
  });
  const stays = isTenant ? ` ${name} stays in Tenants.` : '';
  const withdraw: Turn = {
    label: 'Mark as withdrawn',
    title: `Mark ${name} as withdrawn?`,
    says: `They get no email.${stays}`,
    notice: 'withdrawn',
    run: withdrawAction,
  };
  const undo: Turn = {
    label: 'Undo approval',
    title: `Undo the approval of ${name}?`,
    says: `They get no email.${stays}`,
    notice: 'undone',
    run: (one) => chooseAction(one, false),
  };
  const reopen: Turn = {
    label: 'Reopen',
    title: `Reopen ${name}’s application?`,
    says: told ? 'They were emailed that they were declined. Let them know.' : 'They get no email.',
    notice: 'reopened',
    run: reopenAction,
  };
  const turns =
    status === 'APPROVED' ? [undo, withdraw] : OPEN.includes(status) ? [withdraw] : [reopen];
  const ending = ({ label, title }: Turn): Ending => ({
    ...{ label, title, confirm: label, pending: 'Saving…', done: '' },
    failed: 'The application could not be saved. Try again.',
  });
  return (
    <>
      <RowMenu label={`More about ${name}`} closes className={className}>
        <button type="button" onClick={() => setEditing(true)}>
          Edit application
        </button>
        {turns.map((one) => (
          <button key={one.label} type="button" onClick={() => setTurn(one)}>
            {one.label}
          </button>
        ))}
        <button type="button" className="danger" onClick={deletion.ask}>
          Delete application
        </button>
      </RowMenu>
      {editing &&
        createPortal(
          <ApplicationDialog entry={entry} scope={scope} close={() => setEditing(false)} />,
          document.body,
        )}
      {turn &&
        createPortal(
          <Question
            ending={ending(turn)}
            tone="primary"
            run={async () => {
              const answer = await turn.run(id);
              if ('problems' in answer) return { message: answer.message };
            }}
            close={() => setTurn(null)}
            done={() => load(applicationsRedirectUrl(id, turn.notice, scope))}
          >
            {turn.says}
          </Question>,
          document.body,
        )}
      {deletion.dialog}
    </>
  );
}
