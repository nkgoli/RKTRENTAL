'use client';

import { useRef, useState } from 'react';
import { copyText } from '@/components/ui/copy';
import styles from './invitations.module.css';

async function post(url: string, body: unknown) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Request failed. Reload to check its status.');
  return result;
}
function message(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Unable to complete the request. Reload to check its status.';
}
export function InvitationDelivery({
  id,
  generation,
  requestKey,
  link,
  expired,
  submitted,
  archived,
  tried,
  mails,
}: {
  id: string;
  generation: number;
  requestKey: string;
  link?: string;
  expired: boolean;
  submitted: boolean;
  /** The property takes no more applications, and its links no longer open. */
  archived: boolean;
  /** An email with this link was sent, or was to be. */
  tried: boolean;
  /** Whether there is a mail server to send it. */
  mails: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  async function send(intent: 'send' | 'renew') {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      await post(`/api/applications/invitations/${id}`, { intent, generation, requestKey });
      window.location.reload();
    } catch (e) {
      setError(message(e));
      setBusy(false);
      pending.current = false;
    }
  }
  if (submitted) return null;
  if (archived)
    return <p className={styles.notice}>This home is archived, so the invitation is closed.</p>;
  return (
    <>
      {!expired && link && (
        <label className={styles.field}>
          Private application link
          <input
            aria-label="Private application link"
            readOnly
            value={link}
            onFocus={(e) => e.target.select()}
          />
          <small>Share only with this applicant.</small>
        </label>
      )}
      <div className={styles.actions}>
        {expired ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() => send('renew')}
          >
            {busy ? 'Renewing…' : 'Renew link'}
          </button>
        ) : (
          <>
            <button
              type="button"
              className={`btn btn-${mails ? 'secondary' : 'primary'}`}
              disabled={!link}
              onClick={async () => {
                if (await copyText(link!)) setCopied(true);
                else setError('Select and copy the private link above.');
              }}
            >
              Copy link
            </button>
            {mails && (
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !link}
                onClick={() => send('send')}
              >
                {busy ? 'Sending…' : tried ? 'Send again' : 'Send email'}
              </button>
            )}
          </>
        )}
      </div>
      {copied && <p role="status">Link copied.</p>}
      {error && (
        <p role="alert" className={styles.error}>
          {error}
        </p>
      )}
    </>
  );
}
