'use client';

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { HomeArt, type HomeKind } from '@/components/art/HomeArt';
import { HouseRocket } from '@/components/art/HouseRocket';
import { Scene } from '@/components/art/Scene';
import { celebrate } from '@/components/art/celebrate';
import { cx } from '@/components/ui/cx';
import { Glyph } from '@/components/lease-document/icons';
import ws from '@/components/lease-document/workspace.module.css';
import { agreementDocument } from '@/lib/esign/agreement-document';
import { AgreementSheet } from './AgreementSheet';
import { CopySigningLink } from './SigningActions';
import { FileLinks } from './FileLinks';
import { SignForm } from './SignForm';
import { Signers, signerRows } from './Signers';
import { useSigning, type SignatureValues, type SigningView } from './useSigning';
import styles from './signing.module.css';

const SIGNED_FILE = 'Signed lease agreement.pdf';

function state(view: SigningView): { text: string; tone: string } {
  if (view.archiveStatus === 'ARCHIVED') return { text: 'Signed', tone: 'ok' };
  if (view.status === 'SIGNED') return { text: 'Signed', tone: 'busy' };
  const done = view.signers.filter((signer) => signer.signedAt).length;
  return { text: `${done} of ${view.signers.length} signed`, tone: 'draft' };
}

/** Whether any of an element can be seen. */
function useOnScreen(element: RefObject<HTMLElement | null>): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!element.current || !('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting));
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [element]);
  return seen;
}

/** The signed file, or how far along it is. */
function SignedFile({
  view,
  checking,
  onRetry,
}: {
  view: SigningView;
  checking: boolean;
  onRetry: () => void;
}) {
  if (view.archiveStatus === 'ARCHIVED' && view.archiveDocumentId)
    return (
      <section>
        <h2>Files</h2>
        <ul className={styles.files}>
          <li>
            <span>{SIGNED_FILE}</span>
            <FileLinks id={view.archiveDocumentId} name={SIGNED_FILE} mimeType="application/pdf" />
          </li>
        </ul>
      </section>
    );
  const failed = view.archiveStatus === 'PDF_FAILED';
  return (
    <section>
      <h2>Files</h2>
      <p className={styles.pending} role="status" data-tone={failed ? 'warn' : undefined}>
        {failed
          ? 'The signed PDF is not ready. All signatures are saved.'
          : 'Preparing the signed PDF…'}
      </p>
      {failed && (
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          disabled={checking}
          onClick={onRetry}
        >
          {checking ? 'Checking…' : 'Try again'}
        </button>
      )}
    </section>
  );
}

/** A lease to read and sign: the document on the left, the signature on the right. */
export function SigningPage({
  leaseId,
  place,
  home,
  back,
  initial,
  problem,
}: {
  leaseId: string;
  /** Property and unit, "Maple Court · Unit 3A". */
  place: string;
  home?: { seed: string; kind: HomeKind };
  back: { href: string; label: string };
  initial: SigningView | null;
  /** Why there is nothing to sign, when there is not. */
  problem: string | null;
}) {
  const { view, error, stale, updated, setUpdated, checking, signing, check, sign } = useSigning(
    leaseId,
    initial,
    problem,
  );
  const [fullName, setFullName] = useState('');
  const [justSigned, setJustSigned] = useState(false);
  const alert = useRef<HTMLDivElement>(null);
  const done = useRef<HTMLParagraphElement>(null);
  const side = useRef<HTMLElement>(null);
  const reached = useOnScreen(side);
  const snapshot = view?.snapshot;
  const document = useMemo(() => (snapshot ? agreementDocument(snapshot) : null), [snapshot]);
  const me = view?.signers.find((signer) => signer.id === view.myPartyId);
  const signers = signerRows(view?.signers ?? [], {
    landlord: document?.landlord,
    mine: view?.myPartyId,
  });

  useEffect(() => {
    if (error) alert.current?.focus();
  }, [error]);
  useEffect(() => {
    if (!justSigned) return;
    done.current?.focus();
    celebrate(done.current);
  }, [justSigned]);

  const onSign = async (values: SignatureValues) => {
    const refused = await sign(values);
    if (!refused) setJustSigned(true);
    return refused;
  };
  const now = view && state(view);

  return (
    <div className={cx(ws.page, styles.page)} data-focus="own">
      <header className={ws.bar}>
        <a className={ws.back} href={back.href} aria-label={back.label} title={back.label}>
          <Glyph name="back" />
        </a>
        {home && (
          <span className={ws.homeTile} aria-hidden="true">
            <HomeArt {...home} />
          </span>
        )}
        <div className={cx(ws.identity, styles.identity)}>
          <h1>{place}</h1>
        </div>
        {now && (
          <span className={ws.status} data-tone={now.tone} role="status">
            {now.text}
          </span>
        )}
      </header>

      {!view || !document ? (
        <main className={styles.nothing}>
          <Scene name="leases" className={styles.scene} />
          <h2>Nothing to sign right now</h2>
          <p role="alert">{error}</p>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={checking}
            onClick={() => void check()}
          >
            {checking ? 'Checking…' : 'Check again'}
          </button>
        </main>
      ) : (
        <div className={styles.body}>
          <main className={ws.canvas} tabIndex={0} aria-label="Lease agreement">
            <AgreementSheet
              document={document}
              signers={signers.map((signer) => ({
                ...signer,
                // The signature lands on its line as it is typed.
                signature: signer.signature ?? (signer.you && !stale ? fullName.trim() : null),
              }))}
            />
          </main>
          <aside className={cx(ws.right, styles.side)} ref={side}>
            {error && (
              <div className={styles.alert} role="alert" tabIndex={-1} ref={alert}>
                <p>{error}</p>
                <button
                  type="button"
                  className={ws.textButton}
                  disabled={checking}
                  onClick={() => void check()}
                >
                  {checking ? 'Checking…' : 'Check again'}
                </button>
              </div>
            )}
            {updated && !error && (
              <div className={styles.alert} data-tone="warn" role="status">
                <p>This lease changed. Read it again before you sign.</p>
                <button type="button" className={ws.textButton} onClick={() => setUpdated(false)}>
                  OK
                </button>
              </div>
            )}
            <section>
              <h2>Signatures</h2>
              <Signers signers={signers} />
              {!me && view.status !== 'SIGNED' && <CopySigningLink leaseId={leaseId} />}
            </section>
            {me?.signedAt ? (
              <p className={styles.done} role="status" tabIndex={-1} ref={done}>
                <Glyph name="check" />
                You signed this lease.
                <HouseRocket flying />
              </p>
            ) : (
              me && (
                <SignForm
                  email={me.email}
                  consentText={view.consentText}
                  version={`${view.id}:${view.snapshotHash}`}
                  fullName={fullName}
                  onFullName={setFullName}
                  disabled={stale || checking}
                  signing={signing}
                  onSign={onSign}
                />
              )
            )}
            {view.status === 'SIGNED' && (
              <SignedFile view={view} checking={checking} onRetry={() => void check()} />
            )}
          </aside>
          {me && !me.signedAt && !reached && (
            <a className={cx('btn btn-primary', styles.jump)} href="#sign">
              Sign
            </a>
          )}
        </div>
      )}
    </div>
  );
}
