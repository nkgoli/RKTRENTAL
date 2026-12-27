'use client';

import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import ws from '@/components/lease-document/workspace.module.css';
import look from '@/components/look/look.module.css';
import { RuleFolds } from '@/components/rules/RuleFolds';
import { Icon } from '@/components/shell/Icons';
import { cx } from '@/components/ui/cx';
import { agreementDocument } from '@/lib/esign/agreement-document';
import type { RuleText } from '@/lib/rules/core';
import { AgreementSheet } from './AgreementSheet';
import { CopySigningLink } from './SigningActions';
import { FileLinks } from './FileLinks';
import { SignForm } from './SignForm';
import { Signers, signerRows } from './Signers';
import { useSigning, type SignatureValues, type SigningView } from './useSigning';
import styles from './signing.module.css';

const SIGNED_FILE = 'Signed lease agreement.pdf';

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
      <section className={look.sec}>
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
    <section className={look.sec}>
      <h2>Files</h2>
      <p className={styles.pending} role="status" data-tone={failed ? 'warn' : undefined}>
        {failed
          ? 'The signed PDF is not ready. All signatures are saved.'
          : 'Preparing the signed PDF…'}
      </p>
      {failed && (
        <button type="button" className="btn btn-secondary" disabled={checking} onClick={onRetry}>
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
  back,
  initial,
  problem,
  rules,
  today,
}: {
  leaseId: string;
  /** Property and unit, "Maple Court · Unit 3A". */
  place: string;
  back: { href: string; label: string };
  initial: SigningView | null;
  /** Why there is nothing to sign, when there is not. */
  problem: string | null;
  /** The house rules that come with it. Nobody signs those. */
  rules: readonly RuleText[];
  /** Where the server is. */
  today: string;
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
    if (justSigned) done.current?.focus();
  }, [justSigned]);

  const onSign = async (values: SignatureValues) => {
    const refused = await sign(values);
    if (!refused) setJustSigned(true);
    return refused;
  };
  const signed = view?.status === 'SIGNED';

  return (
    <div className={cx(ws.page, styles.page)} data-focus="own">
      <header className={ws.bar}>
        <a
          className={cx('btn btn-secondary', look.square)}
          href={back.href}
          aria-label={back.label}
          title={back.label}
        >
          <Icon name="left" />
        </a>
        <h1 className={ws.name}>
          <b>{place}</b>
        </h1>
        {view && (
          <span className={cx(ws.status, styles.standing)} role="status">
            {signed && <Icon name="check" size={16} weight={2} />}
            {signed
              ? 'Signed'
              : `${view.signers.filter((signer) => signer.signedAt).length} of ${view.signers.length} signed`}
          </span>
        )}
      </header>

      {!view || !document ? (
        <main className={styles.nothing}>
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
        <div className={cx(ws.sides, styles.sides)}>
          <main className={ws.desk} tabIndex={0} aria-label="Lease agreement">
            <AgreementSheet
              document={document}
              signers={signers.map((signer) => ({
                ...signer,
                // The signature lands on its line as it is typed.
                signature: signer.signature ?? (signer.you && !stale ? fullName.trim() : null),
              }))}
            />
          </main>
          <aside className={cx(ws.panel, styles.side)} ref={side}>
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
            <section className={look.sec}>
              <h2>Signatures</h2>
              <Signers signers={signers} />
              {!me && view.status !== 'SIGNED' && <CopySigningLink leaseId={leaseId} />}
            </section>
            {rules.length > 0 && (
              <section className={styles.rules} aria-labelledby="rules">
                <div className={look.sec}>
                  <h2 id="rules">House rules</h2>
                </div>
                <RuleFolds rules={rules} today={today} />
              </section>
            )}
            {me?.signedAt ? (
              <p className={cx(look.sec, styles.done)} role="status" tabIndex={-1} ref={done}>
                <span data-mark="paid">
                  <Icon name="check" size={18} weight={2} />
                </span>
                You signed this lease.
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
            {signed && <SignedFile view={view} checking={checking} onRetry={() => void check()} />}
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
