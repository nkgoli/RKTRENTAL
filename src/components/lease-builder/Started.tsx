import { useEffect, useRef, type Ref } from 'react';
import { Launch } from '@/components/art/Launch';
import { celebrate } from '@/components/art/celebrate';
import { cx } from '@/components/ui';
import {
  CopySigningLink,
  EmailSigners,
  SendForSignature,
} from '@/components/lease-signing/SigningActions';
import { Signers } from '@/components/lease-signing/Signers';
import ws from '@/components/lease-document/workspace.module.css';
import { emailProblem, type EmailedSigner } from '@/lib/esign/signers';
import type { Signer } from './ReviewStep';
import { Glyph } from './icons';
import styles from './lease-builder.module.css';

/** What happened, and who signs next. */
export function Started({
  leaseId,
  sent,
  message,
  emailed,
  signers,
  heading,
  onSent,
}: {
  leaseId: string;
  sent: boolean;
  /** Why it started but was not sent. */
  message?: string;
  /** Whom it was emailed to. Left out when nobody was. */
  emailed?: EmailedSigner[];
  signers: Signer[];
  heading: Ref<HTMLHeadingElement>;
  onSent: (emailed?: EmailedSigner[]) => void;
}) {
  const mark = useRef<HTMLSpanElement>(null);
  const problem = (sent && emailed && emailProblem(emailed)) || undefined;
  // Somebody does not know yet that there is a lease to sign.
  const failed = Boolean(problem) && emailed!.some(({ mail }) => !mail || mail.state === 'failed');
  const off = !message && !problem;
  useEffect(() => {
    if (off) celebrate(mark.current);
  }, [off, sent]);
  const mailTo = (id: string) =>
    emailed?.find(({ tenantId }) => (tenantId ?? 'landlord') === id)?.mail;
  const kept = emailed?.some(({ mail }) => mail?.state === 'kept');
  // Without an email nobody would know to sign, so the link has to be shared.
  const share = sent && (!emailed || Boolean(problem));
  const mine = sent && signers.some((signer) => signer.you);
  const button = (first: boolean) => `btn ${first ? 'btn-primary' : 'btn-secondary'}`;
  return (
    <div className={cx(ws.canvas, styles.started)}>
      <section className={styles.startedCard}>
        <Launch off={off} />
        <span
          ref={mark}
          className={styles.startedMark}
          data-tone={off ? 'ok' : 'warn'}
          aria-hidden="true"
        >
          <Glyph name={off ? 'check' : 'alert'} />
        </span>
        <h2 id="step-title" tabIndex={-1} ref={heading}>
          {failed
            ? 'Lease started, email failed'
            : sent
              ? 'Lease sent'
              : message
                ? 'Lease started, not sent'
                : 'Lease started'}
        </h2>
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
        <div className={styles.startedActions}>
          {!sent && <SendForSignature leaseId={leaseId} onSent={onSent} />}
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
          <a className={button(sent && !share && !mine)} href={`/leases/${leaseId}`}>
            View lease
          </a>
        </div>
      </section>
    </div>
  );
}
