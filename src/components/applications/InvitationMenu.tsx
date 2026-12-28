'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  saveInvitationAction,
  withdrawInvitationAction,
  type InvitationField,
} from '@/app/(manager)/leasing/actions';
import { applicationsRedirectUrl } from '@/lib/screening/redirect';
import type { ScopeFilter } from '@/lib/workspace/scope';
import { Question } from '../look/Question';
import { EntryDialog } from '../returns/EntryDialog';
import { load } from '../shell/go';
import { Field, Input, RowMenu } from '../ui';
import { HomeField, useHomesToLet } from './HomeField';

/** Somebody who was asked to apply and hasn't yet. */
export type InvitationEntry = {
  id: string;
  name: string;
  email: string;
  home: { id: string; name: string };
  /** They have saved what they filled in so far. */
  begun: boolean;
  /** Their link still opens the application. */
  works: boolean;
};

type Problems = Partial<Record<InvitationField, string>>;

function InvitationDialog({ entry, close }: { entry: InvitationEntry; close: () => void }) {
  const { id, name, email, home: kept, begun } = entry;
  const homes = useHomesToLet(kept.id);
  const [home, choose] = useState(kept.id);
  const [isTheirs, setIsTheirs] = useState(true);
  return (
    <EntryDialog<Problems, { saved: true; renewed: boolean }>
      noun="invitation"
      id={id}
      onSave={(_, data) => saveInvitationAction(id, data)}
      tell={({ renewed }) =>
        renewed ? { message: 'Saved. Send them the new link.', tone: 'success' } : null
      }
      onClose={close}
    >
      {(problems) => (
        <>
          <Field label="Full name" error={problems.name}>
            <Input
              name="name"
              autoComplete="off"
              maxLength={120}
              defaultValue={name}
              data-autofocus=""
              required
            />
          </Field>
          <Field
            label="Email"
            error={problems.email}
            hint={begun && !isTheirs ? 'What they have filled in is deleted.' : undefined}
          >
            <Input
              name="email"
              type="email"
              autoComplete="off"
              maxLength={254}
              defaultValue={email}
              onChange={({ target }) => setIsTheirs(target.value.trim().toLowerCase() === email)}
              required
            />
          </Field>
          <HomeField
            homes={homes}
            kept={kept}
            home={home}
            choose={choose}
            problem={problems.home}
          />
        </>
      )}
    </EntryDialog>
  );
}

/** What the office can do about an invitation by hand. */
export function InvitationMenu({
  entry,
  scope,
  className,
}: {
  entry: InvitationEntry;
  /** Where the applications are that it would have been among. */
  scope: ScopeFilter;
  className?: string;
}) {
  const { id, name, begun, works } = entry;
  const [open, setOpen] = useState<'edit' | 'withdraw' | null>(null);
  const close = () => setOpen(null);
  return (
    <>
      <RowMenu label={`More about ${name}`} closes className={className}>
        <button type="button" onClick={() => setOpen('edit')}>
          Edit invitation
        </button>
        <button type="button" className="danger" onClick={() => setOpen('withdraw')}>
          Withdraw invitation
        </button>
      </RowMenu>
      {open === 'edit' && <InvitationDialog entry={entry} close={close} />}
      {open === 'withdraw' &&
        createPortal(
          <Question
            ending={{
              label: 'Withdraw invitation',
              title: `Withdraw ${name}’s invitation?`,
              confirm: 'Withdraw invitation',
              pending: 'Withdrawing…',
              done: '',
              failed: 'The invitation could not be withdrawn. Try again.',
            }}
            run={async () => {
              const answer = await withdrawInvitationAction(id);
              if ('problems' in answer) return { message: answer.message };
            }}
            close={close}
            done={() => load(applicationsRedirectUrl(null, 'uninvited', scope))}
          >
            {[
              works ? 'Their link stops working.' : 'Their link doesn’t work any more.',
              begun && 'What they have filled in is deleted.',
            ]
              .filter(Boolean)
              .join(' ')}
          </Question>,
          document.body,
        )}
    </>
  );
}
