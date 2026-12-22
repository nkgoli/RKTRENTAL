'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { EsignEnvelope } from '@/lib/esign/types';

export type SigningView = EsignEnvelope & {
  snapshot: unknown;
  /** The signer reading this, when they are one. */
  myPartyId: string | null;
  consentText: string;
  consentVersion: string;
};

export type SignatureValues = { fullName: string; phone: string; consent: boolean };
export type SignatureErrors = Partial<Record<keyof SignatureValues, string>>;

const CHECK_EVERY = 15_000;
const LOST = 'Could not reach RocketRental. Check your connection and try again.';

export function checkSignature({ fullName, phone, consent }: SignatureValues): SignatureErrors {
  const errors: SignatureErrors = {};
  const name = fullName.trim();
  if (name.length < 2 || name.length > 200 || !/\p{L}/u.test(name) || /[\x00-\x1f\x7f]/.test(name))
    errors.fullName = 'Enter your full name.';
  if (
    !/^\+?[\d\s().-]+$/.test(phone.trim()) ||
    !/^\d{7,15}$/.test(phone.replace(/\D/g, '')) ||
    phone.trim().length > 40
  )
    errors.phone = 'Enter a phone number with 7 to 15 digits.';
  if (!consent) errors.consent = 'Check this box to sign.';
  return errors;
}

/** The agreement as it stands on the server, checked again while signatures or the PDF are due. */
export function useSigning(leaseId: string, initial: SigningView | null, opening: string | null) {
  const [view, setView] = useState(initial);
  const [error, setError] = useState(opening ?? '');
  /** The version on screen can no longer be signed. */
  const [stale, setStale] = useState(Boolean(opening));
  /** A newer version replaced the one that was being read. */
  const [updated, setUpdated] = useState(false);
  const [checking, setChecking] = useState(false);
  const [signing, setSigning] = useState(false);
  const shown = useRef(initial);
  /** Counts signatures sent, so a check that began before one cannot undo what it shows. */
  const sent = useRef(0);
  const endpoint = `/api/leases/${encodeURIComponent(leaseId)}/signing`;

  const show = useCallback((next: SigningView) => {
    const before = shown.current;
    if (before && (before.id !== next.id || before.snapshotHash !== next.snapshotHash))
      setUpdated(true);
    shown.current = next;
    setView(next);
    setStale(false);
    setError('');
  }, []);

  const check = useCallback(
    async (quiet = false) => {
      const began = sent.current;
      if (!quiet) setChecking(true);
      try {
        const response = await fetch(endpoint, { cache: 'no-store' });
        const body = await response.json();
        if (began !== sent.current) return;
        if (response.ok) return show(body);
        // A hiccup in the background is not worth interrupting anyone for.
        if (quiet && response.status >= 500) return;
        setStale(true);
        setError(body.error || 'The lease could not be loaded.');
      } catch {
        if (!quiet) setError(LOST);
      } finally {
        if (!quiet) setChecking(false);
      }
    },
    [endpoint, show],
  );

  const waiting = Boolean(view) && view?.archiveStatus !== 'ARCHIVED' && !stale;
  useEffect(() => {
    if (!waiting || signing) return;
    const timer = setInterval(() => {
      if (document.visibilityState === 'visible') void check(true);
    }, CHECK_EVERY);
    return () => clearInterval(timer);
  }, [waiting, signing, check]);

  /** Returns what to fix, or null once the signature is recorded. */
  const sign = useCallback(
    async (values: SignatureValues): Promise<SignatureErrors | null> => {
      const current = shown.current;
      const me = current?.signers.find((party) => party.id === current.myPartyId);
      if (!current || !me) return {};
      sent.current += 1;
      setSigning(true);
      setError('');
      try {
        const response = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            agreementId: current.id,
            snapshotHash: current.snapshotHash,
            ...values,
            email: me.email,
            consentVersion: current.consentVersion,
          }),
        });
        const body = await response.json();
        if (response.ok) {
          setUpdated(false);
          show({ ...current, ...body });
          return null;
        }
        setError(
          body.error || 'Your signature could not be confirmed. Check again before retrying.',
        );
        if ([401, 404, 409].includes(response.status)) setStale(true);
        return body.field ? { [body.field]: body.error } : {};
      } catch {
        // Signing twice records nothing new, so checking first is always safe.
        setError('Your signature could not be confirmed. Check again before retrying.');
        return {};
      } finally {
        setSigning(false);
      }
    },
    [endpoint, show],
  );

  return { view, error, setError, stale, updated, setUpdated, checking, signing, check, sign };
}
