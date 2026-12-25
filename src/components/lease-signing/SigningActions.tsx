'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState, useTransition } from 'react';
import {
  emailSignersAction,
  prepareSigningAction,
  type SendState,
} from '@/app/(manager)/leases/new/actions';
import { useToast } from '@/components/ui';
import { copyText } from '@/components/ui/copy';
import { emailProblem, type EmailedSigner } from '@/lib/esign/signers';
import styles from './signing.module.css';

/** The page each person signs on, to share by hand. It opens for nobody but them. */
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
      onClick={async () => {
        if (await copyText(`${window.location.origin}/sign/leases/${leaseId}`))
          toast.success('Signing link copied');
        else toast.error('The link could not be copied.');
      }}
    >
      Copy signing link
    </button>
  );
}

type Run = () => Promise<SendState>;

/** A button that emails people, and says what went wrong. */
function SendButton({
  run,
  label,
  className,
  failure,
  onDone,
}: {
  run: Run;
  label: string;
  className: string;
  /** What to say when it could not even be tried. */
  failure: string;
  onDone: (result: SendState) => void;
}) {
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
              const result = await run();
              if (!result.ok) setMessage(result.message || failure);
              if (result.ok || result.emailed) onDone(result);
            } catch {
              setMessage(`${failure} Try again.`);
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

/** Freezes the lease as it reads now, opens it for signatures and emails everyone who signs. */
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
  onSent?: (emailed?: EmailedSigner[]) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  return (
    <SendButton
      run={() => prepareSigningAction(leaseId)}
      label={label}
      className={className}
      failure="The lease could not be sent."
      onDone={({ emailed }) => {
        if (onSent) return onSent(emailed);
        const problem = emailed && emailProblem(emailed);
        if (problem) toast.error(problem);
        else toast.success('Lease sent');
        router.refresh();
      }}
    />
  );
}

/** Emails everyone who has not signed yet, for the first time or once more. */
export function EmailSigners({
  leaseId,
  label,
  className = 'btn btn-secondary',
  onSent,
}: {
  leaseId: string;
  label: string;
  className?: string;
  /** Shows what became of each email. When left out, the page is shown again. */
  onSent?: (emailed: EmailedSigner[]) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  return (
    <SendButton
      run={async () => {
        const result = await emailSignersAction(leaseId);
        return onSent && result.emailed ? { ok: true, emailed: result.emailed } : result;
      }}
      label={label}
      className={className}
      failure="The email could not be sent."
      onDone={({ emailed = [] }) => {
        const now = emailed.filter(({ before }) => !before);
        const kept = now.some(({ mail }) => mail?.state === 'kept');
        if (!emailProblem(emailed))
          toast.success(
            kept
              ? 'Sandbox email ready to view'
              : `Emailed ${now.length > 2 ? `${now.length} people` : now.map(({ name }) => name).join(' and ')}`,
          );
        if (onSent) onSent(emailed);
        else router.refresh();
      }}
    />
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
