'use client';

import { useId, useState } from 'react';
import {
  removeMemberAction,
  saveMemberAction,
  type SavedMember,
} from '@/app/(manager)/team/actions';
import { Field, Input } from '@/components/ui';
import type { ToastInput } from '@/components/ui/Toast';
import { AREA, AREAS, type Access } from '@/lib/auth/areas';
import { listText } from '@/lib/lease-create/format';
import { mailProblem } from '@/lib/mail/status';
import type { TeamRow } from '@/lib/team/service';
import type { MemberErrors } from '@/lib/team/validation';
import look from '../look/look.module.css';
import { EntryDialog } from '../returns/EntryDialog';
import { cx } from '../ui/cx';
import styles from './team.module.css';

/** What became of the link that lets somebody in. */
function told({ name, invite }: SavedMember): ToastInput | null {
  if (!invite) return null;
  const problem = invite.mail ? mailProblem(invite.mail, name) : invite.message;
  if (problem) return { tone: 'error', message: `${name} was saved. ${problem}` };
  return {
    tone: 'success',
    message: invite.mail?.state === 'kept' ? 'Sandbox email ready to view' : `${name} was invited`,
  };
}

/** What they may do: all of it, or only what is in some areas. */
function AccessFields({ given, problem }: { given?: Access; problem?: string }) {
  const wrong = useId();
  const [all, setAll] = useState(given === 'ALL');
  return (
    <fieldset
      className={cx(look.set, styles.access)}
      aria-describedby={problem ? wrong : undefined}
      aria-invalid={problem ? true : undefined}
      tabIndex={problem ? -1 : undefined}
    >
      <legend className="field-label">Access</legend>
      <div className={cx(look.seg, look.wide)}>
        {(['SOME', 'ALL'] as const).map((value) => (
          <label key={value}>
            <input
              type="radio"
              name="access"
              value={value}
              checked={all === (value === 'ALL')}
              onChange={() => setAll(value === 'ALL')}
            />
            {value === 'ALL' ? 'Everything' : 'Only some'}
          </label>
        ))}
      </div>
      {all ? (
        <p className={styles.note}>Settings, owners and this team too.</p>
      ) : (
        <ul className={styles.areas}>
          {AREAS.map((area) => (
            <li key={area}>
              <label className="check">
                <input
                  type="checkbox"
                  name="area"
                  value={area}
                  defaultChecked={given && given !== 'ALL' && given.includes(area)}
                />
                <span>
                  {AREA[area].name}
                  <small>{AREA[area].covers}</small>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {problem && (
        <span className="field-error" id={wrong} role="alert">
          {problem}
        </span>
      )}
    </fieldset>
  );
}

/** Adds somebody to the team, or changes who they are and what they may do. */
export function MemberDialog({ member, onClose }: { member?: TeamRow; onClose: () => void }) {
  const [email, setEmail] = useState(member?.email ?? '');
  const active = member?.login.state === 'active';
  const moved = active && email.trim().toLowerCase() !== member.email.trim().toLowerCase();
  const leaving = member?.owns.length
    ? `They stay the owner of ${listText(member.owns)}.`
    : active
      ? `${member.email} stops working.`
      : undefined;
  return (
    <EntryDialog<MemberErrors, SavedMember>
      noun="person"
      id={member?.id ?? null}
      request="add"
      size="sm"
      removing={leaving}
      onSave={saveMemberAction}
      onRemove={removeMemberAction}
      tell={told}
      onClose={onClose}
    >
      {(problems) => (
        <>
          <Field label="Name" error={problems.name}>
            <Input name="name" defaultValue={member?.name} autoComplete="off" required />
          </Field>
          <Field label="Email" error={problems.email}>
            <Input
              name="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="off"
              required
            />
          </Field>
          <Field label="Phone" optional error={problems.phone}>
            <Input name="phone" type="tel" defaultValue={member?.phone ?? ''} autoComplete="off" />
          </Field>
          <AccessFields given={member?.access} problem={problems.access} />
          {moved && (
            <p className={styles.note}>
              {member.email} stops working. {member.name} chooses a new password.
            </p>
          )}
        </>
      )}
    </EntryDialog>
  );
}
