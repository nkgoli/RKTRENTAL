'use client';

import { useLayoutEffect, useRef } from 'react';
import {
  CopySigningLink,
  EmailSigners,
  SendForSignature,
} from '@/components/lease-signing/SigningActions';
import { PrintLease, SignedOnPaper } from '@/components/lease-signing/OnPaper';
import { Signers } from '@/components/lease-signing/Signers';
import { Door } from '@/components/look/Panel';
import { emailProblem, type EmailedSigner } from '@/lib/esign/signers';
import type { Signer } from './SendDialog';
import styles from './editor.module.css';

export type Outcome = {
  sent: boolean;
  /** Why it started but was not sent. */
  message?: string;
  /** Whom it was emailed to. Left out when nobody was. */
  emailed?: EmailedSigner[];
  /** They signed it by hand. */
  paper?: boolean;
};

/** What happened, and who signs next. */
export function Sent({
  leaseId,
  outcome: { sent, message, emailed, paper },
  signers,
  onSent,
  onPaper,
}: {
  leaseId: string;
  outcome: Outcome;
  signers: Signer[];
  onSent: (emailed?: EmailedSigner[]) => void;
  onPaper: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => root.current?.focus(), []);
  const problem = (sent && emailed && emailProblem(emailed)) || undefined;
  // Somebody does not know yet that there is a lease to sign.
  const failed = Boolean(problem) && emailed!.some(({ mail }) => !mail || mail.state === 'failed');
  const mailTo = (id: string) =>
    emailed?.find(({ tenantId }) => (tenantId ?? 'landlord') === id)?.mail;
  const kept = emailed?.some(({ mail }) => mail?.state === 'kept');
  // Without an email nobody would know to sign, so the link has to be shared.
  const share = sent && (!emailed || Boolean(problem));
  const mine = sent && signers.some((signer) => signer.you);
  const button = (first?: boolean) => `btn ${first ? 'btn-primary' : 'btn-secondary'}`;
  const [title, mark] = failed
    ? ['Lease started, email failed', 'late']
    : sent
      ? ['Lease sent', 'way']
      : paper
        ? ['Lease signed', 'paid']
        : message
          ? ['Lease started, not sent', 'late']
          : ['Lease started', 'paid'];
  return (
    <div className={styles.sent} ref={root} tabIndex={-1} role="group" aria-label={title}>
      <Door title={title} word mark={mark} />
      {message && <p>{message}</p>}
      {problem && (
        <p role="alert">{emailed!.find(({ mail }) => mail?.problem)?.mail?.problem ?? problem}</p>
      )}
      {sent && (
        <>
          {!emailed && <p>Share the signing link. It isn’t emailed.</p>}
          {kept && <p>Sandbox: emails aren’t sent.</p>}
          <Signers
            signers={signers.map(({ id, name, role, you }) => ({
              key: id,
              name,
              role,
              you,
              mail: mailTo(id),
            }))}
          />
        </>
      )}
      <div className={styles.deeds}>
        {!sent && !paper && (
          <>
            <SendForSignature leaseId={leaseId} onSent={onSent} />
            <SignedOnPaper leaseId={leaseId} onSaved={onPaper} />
            <PrintLease leaseId={leaseId} />
          </>
        )}
        {problem && (
          <EmailSigners
            leaseId={leaseId}
            label="Email signers"
            className={button(true)}
            onSent={onSent}
          />
        )}
        {share && <CopySigningLink leaseId={leaseId} className={button(!problem)} />}
        {mine && (
          <a className={button(!share)} href={`/sign/leases/${leaseId}`}>
            Sign now
          </a>
        )}
        <a className={button(paper || (sent && !share && !mine))} href={`/leases/${leaseId}`}>
          View lease
        </a>
      </div>
    </div>
  );
}
