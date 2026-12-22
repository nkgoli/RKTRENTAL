'use client';

import type { Ref } from 'react';
import { cx, useToast } from '@/components/ui';
import { SendAgreementButton } from '@/components/lease-signing/SendAgreementButton';
import { SigningPanel } from '@/components/lease-signing/SigningPanel';
import ws from '@/components/lease-document/workspace.module.css';
import { listText } from '@/lib/lease-create/format';
import { Glyph } from './icons';
import styles from './lease-builder.module.css';

/** What happened, who signs next, and the signing page underneath. */
export function Started({
  leaseId,
  sent,
  message,
  signers,
  heading,
}: {
  leaseId: string;
  sent: boolean;
  /** Why it started but was not sent. */
  message?: string;
  signers: string[];
  heading: Ref<HTMLHeadingElement>;
}) {
  const toast = useToast();
  const signing = `/sign/leases/${leaseId}`;
  return (
    <div className={cx(ws.canvas, styles.started)}>
      <section className={styles.startedHead}>
        <span className={styles.startedMark} data-tone={message ? 'warn' : 'ok'} aria-hidden="true">
          <Glyph name={message ? 'alert' : 'check'} />
        </span>
        <h2 id="step-title" tabIndex={-1} ref={heading}>
          {sent ? 'Lease sent' : message ? 'Lease started, not sent' : 'Lease started'}
        </h2>
        {message && <p>{message}</p>}
        {sent && (
          <p>
            {signers.length > 0 && `${listText(signers)} sign next. `}No email or text was sent.
          </p>
        )}
        <div className={styles.startedActions}>
          <a className="btn btn-primary" href={`/leases/${leaseId}`}>
            View lease
          </a>
          {sent && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() =>
                navigator.clipboard.writeText(`${window.location.origin}${signing}`).then(
                  () => toast.success('Signing link copied'),
                  () => toast.error('The link could not be copied.'),
                )
              }
            >
              Copy signing link
            </button>
          )}
        </div>
      </section>
      <section className={styles.startedDetail}>
        {sent ? (
          <SigningPanel leaseId={leaseId} documentsHref={`/leases/${leaseId}?tab=documents`} />
        ) : (
          <SendAgreementButton leaseId={leaseId} />
        )}
      </section>
    </div>
  );
}
