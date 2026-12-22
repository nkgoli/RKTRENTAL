import { useEffect, useRef, type Ref } from 'react';
import { Launch } from '@/components/art/Launch';
import { celebrate } from '@/components/art/celebrate';
import { cx } from '@/components/ui';
import { CopySigningLink, SendForSignature } from '@/components/lease-signing/SigningActions';
import { Signers } from '@/components/lease-signing/Signers';
import ws from '@/components/lease-document/workspace.module.css';
import type { Signer } from './ReviewStep';
import { Glyph } from './icons';
import styles from './lease-builder.module.css';

/** What happened, and who signs next. */
export function Started({
  leaseId,
  sent,
  message,
  signers,
  heading,
  onSent,
}: {
  leaseId: string;
  sent: boolean;
  /** Why it started but was not sent. */
  message?: string;
  signers: Signer[];
  heading: Ref<HTMLHeadingElement>;
  onSent: () => void;
}) {
  const mark = useRef<HTMLSpanElement>(null);
  const off = !message;
  useEffect(() => {
    if (off) celebrate(mark.current);
  }, [off, sent]);
  return (
    <div className={cx(ws.canvas, styles.started)}>
      <section className={styles.startedCard}>
        <Launch off={off} />
        <span
          ref={mark}
          className={styles.startedMark}
          data-tone={message ? 'warn' : 'ok'}
          aria-hidden="true"
        >
          <Glyph name={message ? 'alert' : 'check'} />
        </span>
        <h2 id="step-title" tabIndex={-1} ref={heading}>
          {sent ? 'Lease sent' : message ? 'Lease started, not sent' : 'Lease started'}
        </h2>
        {message && <p>{message}</p>}
        {sent && (
          <>
            {/* Nothing is emailed, so without this nobody would know to sign. */}
            <p>Share the signing link. It isn’t emailed.</p>
            <Signers signers={signers.map(({ id, name, role }) => ({ key: id, name, role }))} />
          </>
        )}
        <div className={styles.startedActions}>
          {sent ? (
            <CopySigningLink leaseId={leaseId} className="btn btn-primary" />
          ) : (
            <SendForSignature leaseId={leaseId} onSent={onSent} />
          )}
          {sent && signers.some((signer) => signer.you) && (
            <a className="btn btn-secondary" href={`/sign/leases/${leaseId}`}>
              Sign now
            </a>
          )}
          <a className="btn btn-secondary" href={`/leases/${leaseId}`}>
            View lease
          </a>
        </div>
      </section>
    </div>
  );
}
