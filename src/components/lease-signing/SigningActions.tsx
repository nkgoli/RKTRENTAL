'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import { prepareSigningAction } from '@/app/(manager)/leases/new/actions';
import { useToast } from '@/components/ui';
import styles from './signing.module.css';

/** The page each person signs on. Nothing is emailed, so the link has to be shared. */
export function CopySigningLink({
  leaseId,
  className = 'btn btn-secondary',
}: {
  leaseId: string;
  className?: string;
}) {
  const toast = useToast();
  return (
    <button
      type="button"
      className={className}
      onClick={() =>
        navigator.clipboard.writeText(`${window.location.origin}/sign/leases/${leaseId}`).then(
          () => toast.success('Signing link copied'),
          () => toast.error('The link could not be copied.'),
        )
      }
    >
      Copy signing link
    </button>
  );
}

/** Freezes the lease as it reads now and opens it for signatures. */
export function SendForSignature({
  leaseId,
  label = 'Send for signature',
  className = 'btn btn-primary',
  onSent,
}: {
  leaseId: string;
  label?: string;
  className?: string;
  /** Shows the page again when left out. */
  onSent?: () => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  return (
    <div className={styles.send}>
      <button
        type="button"
        className={className}
        disabled={pending}
        onClick={() =>
          start(async () => {
            setMessage('');
            try {
              const result = await prepareSigningAction(leaseId);
              if (!result.ok) return setMessage(result.message || 'The lease could not be sent.');
              toast.success('Lease sent');
              if (onSent) onSent();
              else router.refresh();
            } catch {
              setMessage('The lease could not be sent. Try again.');
            }
          })
        }
      >
        {pending ? 'Sending…' : label}
      </button>
      {message && <p role="alert">{message}</p>}
    </div>
  );
}

/** Shows the page again once someone signs or the signed PDF is stored. */
export function SigningWatch({
  leaseId,
  signed,
  archiveStatus,
}: {
  leaseId: string;
  /** How many have signed as this page shows it. */
  signed: number;
  archiveStatus: string;
}) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const response = await fetch(`/api/leases/${encodeURIComponent(leaseId)}/signing`, {
          cache: 'no-store',
        });
        const now = await response.json();
        const count = (now.signers ?? []).filter(
          (signer: { signedAt?: string | null }) => signer.signedAt,
        ).length;
        // A refusal means the lease changed, which this page has to show as well.
        if (
          !response.ok
            ? response.status < 500
            : count !== signed || now.archiveStatus !== archiveStatus
        )
          router.refresh();
      } catch {
        // The next check will do.
      }
    }, 15_000);
    return () => clearInterval(timer);
  }, [leaseId, signed, archiveStatus, router]);
  return null;
}

/** Asks for the signed PDF again; checking the agreement retries it. */
export function RetrySignedPdf({ leaseId }: { leaseId: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn btn-secondary btn-sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          await fetch(`/api/leases/${encodeURIComponent(leaseId)}/signing`, {
            cache: 'no-store',
          }).catch(() => undefined);
          router.refresh();
        })
      }
    >
      {pending ? 'Checking…' : 'Try again'}
    </button>
  );
}
