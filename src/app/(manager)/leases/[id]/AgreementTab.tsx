import Link from 'next/link';
import type { ReactNode } from 'react';
import { LeaseSheet, leaseLook } from '@/components/lease-document/LeaseSheet';
import type { SheetSigner } from '@/components/lease-document/Sheet';
import { AgreementSheet } from '@/components/lease-signing/AgreementSheet';
import { FileLinks } from '@/components/lease-signing/FileLinks';
import { Signers } from '@/components/lease-signing/Signers';
import {
  CopySigningLink,
  EmailSigners,
  RetrySignedPdf,
  SendForSignature,
  SigningWatch,
} from '@/components/lease-signing/SigningActions';
import signing from '@/components/lease-signing/signing.module.css';
import { Badge, cx } from '@/components/ui';
import { leaseSummary } from '@/lib/lease-create/lease-summary';
import type { MailChannel } from '@/lib/mail/channel';
import { formatDate } from '@/lib/properties/format';
import type { LeasePaper } from './agreement';
import type { SignatureSummary } from './lease-view';
import styles from './lease-detail.module.css';

type LeaseFile = { id: string; name: string; mimeType: string };

export function CardHead({
  title,
  id,
  children,
}: {
  title: string;
  id: string;
  children?: ReactNode;
}) {
  return (
    <div className="card-header">
      <h2 id={id}>{title}</h2>
      {children}
    </div>
  );
}

/** Who signs, who has, the signed file, and the one thing to do next. */
export function SignaturesCard({
  leaseId,
  open,
  signature,
  email = 'off',
  file,
  listed = true,
  archiveStatus,
  uploadHref,
  ownerless = false,
  chooseOwner,
}: {
  leaseId: string;
  /** The lease is running, so it can be sent. */
  open: boolean;
  signature: SignatureSummary;
  /** Whether emails go out, are only kept in a sandbox, or are not set up. */
  email?: MailChannel['mode'];
  /** The signed lease as it is stored. */
  file: LeaseFile | null;
  /** It isn't shown beside this card already. */
  listed?: boolean;
  archiveStatus: string | null;
  uploadHref: string;
  /** The property has no owner, and so nobody to sign for the landlord. */
  ownerless?: boolean;
  /** Finds somebody. Not for a helper: whoever runs the company says whose a property is. */
  chooseOwner?: ReactNode;
}) {
  const { kind, badge, signers, signedOn, changed } = signature;
  const waiting = open && kind === 'OPEN' ? signers.filter((signer) => !signer.signedAt) : [];
  const others = waiting.filter((signer) => !signer.you);
  const mine = waiting.length > others.length;
  const asked = others.every(({ mail }) => mail && mail.state !== 'failed');
  const send =
    open && (kind === 'NOT_SENT' || kind === 'DECLINED' || (kind === 'OPEN' && !signers.length));
  return (
    <section className="card" aria-labelledby="lease-signatures">
      <CardHead title="Signatures" id="lease-signatures">
        <Badge tone={badge.tone}>{badge.label}</Badge>
      </CardHead>
      {signers.length > 0 && <Signers signers={signers} />}
      {kind === 'RECORDED' && (
        <p className={styles.note}>
          {signedOn ? `Signed ${formatDate(signedOn)}` : 'Marked signed'}
          {!file && ' · PDF not stored'}
        </p>
      )}
      {kind === 'ELSEWHERE' && <p className={styles.note}>Signed outside the app</p>}
      {send && ownerless && <p className={styles.note}>No owner on this property.</p>}
      {kind === 'NOT_SENT' && changed && (
        <p className={styles.note}>The lease changed after it was sent.</p>
      )}
      {kind === 'PDF_PENDING' && <p className={styles.note}>Preparing the signed PDF…</p>}
      {kind === 'PDF_FAILED' && (
        <p className={styles.note}>The signed PDF is not ready. All signatures are saved.</p>
      )}
      {file && listed && (
        <ul className={cx(signing.files, styles.signedFile)}>
          <li>
            <span>{file.name}</span>
            <FileLinks {...file} />
          </li>
        </ul>
      )}
      <div className={styles.cardActions}>
        {mine && (
          <a className="btn btn-primary btn-sm" href={`/sign/leases/${leaseId}`}>
            Review and sign
          </a>
        )}
        {email !== 'off' && others.length > 0 && (
          <EmailSigners
            leaseId={leaseId}
            label={asked ? 'Send reminder' : 'Email signers'}
            className="btn btn-secondary btn-sm"
          />
        )}
        {waiting.length > 0 && (
          <CopySigningLink leaseId={leaseId} className="btn btn-secondary btn-sm" />
        )}
        {send &&
          (ownerless ? (
            chooseOwner
          ) : (
            <SendForSignature
              leaseId={leaseId}
              label={kind === 'NOT_SENT' && !changed ? 'Send for signature' : 'Send again'}
              className="btn btn-primary btn-sm"
            />
          ))}
        {kind === 'PDF_FAILED' && <RetrySignedPdf leaseId={leaseId} />}
        {(kind === 'RECORDED' || kind === 'ELSEWHERE') && !file && (
          <a className="btn btn-secondary btn-sm" href={uploadHref}>
            {kind === 'RECORDED' ? 'Upload PDF' : 'Upload a copy'}
          </a>
        )}
      </div>
      {archiveStatus && signers.length > 0 && kind !== 'SIGNED' && (open || kind !== 'OPEN') && (
        <SigningWatch
          leaseId={leaseId}
          signed={signers.filter((signer) => signer.signedAt).length}
          archiveStatus={archiveStatus}
        />
      )}
    </section>
  );
}

/** The lease itself: as it was sent, or as it reads now. */
function Paper({ paper, signers }: { paper: LeasePaper; signers: SheetSigner[] }) {
  if (paper.kind !== 'draft') return <AgreementSheet document={paper.document} signers={signers} />;
  const { draft, agreement } = paper;
  return (
    <LeaseSheet
      summary={leaseSummary(draft)}
      terms={agreement.terms.filter((term) => term.included)}
      look={leaseLook(draft.template, agreement.context)}
      signers={signers}
    />
  );
}

/** The lease beside what can be done with it. */
export function AgreementTab({
  paper,
  file = null,
  signers,
  documentsHref,
  children,
}: {
  paper: LeasePaper | null;
  /** The signed lease, where that is all there is of it. */
  file?: LeaseFile | null;
  signers: SheetSigner[];
  documentsHref: string;
  /** The cards beside it. */
  children: ReactNode;
}) {
  return (
    <div className={styles.agreement}>
      <div className={styles.beside}>{children}</div>
      <div
        className={cx(styles.paperCol, paper && styles.desk)}
        role="region"
        aria-label="Lease agreement"
      >
        {paper ? (
          <Paper paper={paper} signers={signers} />
        ) : (
          <div className={cx('card', styles.noPaper)}>
            <p>{file?.name ?? 'No lease wording here.'}</p>
            {file ? (
              <FileLinks {...file} />
            ) : (
              <Link className="btn btn-secondary btn-sm" href={documentsHref}>
                Lease documents
              </Link>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
