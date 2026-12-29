import Link from 'next/link';
import type { ReactNode } from 'react';
import { LeaseSheet, leaseLook } from '@/components/lease-document/LeaseSheet';
import type { SheetSigner } from '@/components/lease-document/Sheet';
import { AgreementSheet } from '@/components/lease-signing/AgreementSheet';
import { FileLinks } from '@/components/lease-signing/FileLinks';
import { LeasePapers } from '@/components/lease-signing/LeasePapers';
import {
  PrintLease,
  SignaturesMenu,
  SignedOnPaper,
  UploadCopy,
} from '@/components/lease-signing/OnPaper';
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
import { dateIn } from '@/lib/reader-day';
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
  written,
  printable,
  email = 'off',
  files,
  listed = true,
  archiveStatus,
  ownerless = false,
  chooseOwner,
  zone,
}: {
  leaseId: string;
  /** The lease is running, so it can be sent. */
  open: boolean;
  signature: SignatureSummary;
  /** It was written here, so it could still be sent. */
  written: boolean;
  /** Its wording is here, so it can be printed. */
  printable: boolean;
  /** Whether emails go out, are only kept in a sandbox, or are not set up. */
  email?: MailChannel['mode'];
  /** The signed lease as it is stored. */
  files: LeaseFile[];
  /** They aren't shown beside this card already. */
  listed?: boolean;
  archiveStatus: string | null;
  /** The property has no owner, and so nobody to sign for the landlord. */
  ownerless?: boolean;
  /** Finds somebody. Not for a helper: whoever runs the company says whose a property is. */
  chooseOwner?: ReactNode;
  /** Of whoever reads when it was signed. */
  zone?: string;
}) {
  const { kind, badge, signers, changed } = signature;
  const signedOn = signature.signedOn && dateIn(zone, signature.signedOn);
  const waiting = open && kind === 'OPEN' ? signers.filter((signer) => !signer.signedAt) : [];
  const others = waiting.filter((signer) => !signer.you);
  const mine = waiting.length > others.length;
  const asked = others.every(({ mail }) => mail && mail.state !== 'failed');
  const unsigned =
    kind === 'NOT_SENT' || kind === 'DECLINED' || (kind === 'OPEN' && !signers.length);
  const send = open && unsigned;
  const more = kind === 'ELSEWHERE' ? 'paper' : kind === 'OPEN' && !unsigned ? 'sent' : null;
  const secondary = 'btn btn-secondary btn-sm';
  // What comes first is what to do next.
  const actions = [
    mine && (
      <a className="btn btn-primary btn-sm" href={`/sign/leases/${leaseId}`}>
        Review and sign
      </a>
    ),
    email !== 'off' && others.length > 0 && (
      <EmailSigners
        leaseId={leaseId}
        label={asked ? 'Send reminder' : 'Email signers'}
        className={secondary}
      />
    ),
    waiting.length > 0 && <CopySigningLink leaseId={leaseId} className={secondary} />,
    send &&
      (ownerless ? (
        chooseOwner
      ) : (
        <SendForSignature
          leaseId={leaseId}
          label={kind === 'NOT_SENT' && !changed ? 'Send for signature' : 'Send again'}
          className="btn btn-primary btn-sm"
        />
      )),
    kind === 'PDF_FAILED' && <RetrySignedPdf leaseId={leaseId} />,
    unsigned && <SignedOnPaper leaseId={leaseId} className={secondary} />,
    unsigned && printable && <PrintLease leaseId={leaseId} className={secondary} />,
    (kind === 'RECORDED' || kind === 'ELSEWHERE') && !files.length && (
      <UploadCopy leaseId={leaseId} className={secondary} />
    ),
  ].filter(Boolean);
  return (
    <section className="card" aria-labelledby="lease-signatures">
      <CardHead title="Signatures" id="lease-signatures">
        <span className={styles.state}>
          <Badge tone={badge.tone}>{badge.label}</Badge>
          {more && (
            <SignaturesMenu
              leaseId={leaseId}
              state={more}
              signedOn={signedOn?.toISOString().slice(0, 10) ?? null}
              signed={signers.filter(({ signedAt }) => signedAt).map(({ name }) => name)}
              written={written}
              printable={printable}
            />
          )}
        </span>
      </CardHead>
      {signers.length > 0 && <Signers signers={signers} />}
      {kind === 'RECORDED' && (
        <p className={styles.note}>
          {signedOn ? `Signed ${formatDate(signedOn)}` : 'Marked signed'}
          {!files.length && ' · PDF not stored'}
        </p>
      )}
      {kind === 'ELSEWHERE' && (
        <p className={styles.note}>
          {signedOn ? `Signed ${formatDate(signedOn)}` : 'Signed outside the app'}
        </p>
      )}
      {send && ownerless && <p className={styles.note}>No owner on this property.</p>}
      {kind === 'NOT_SENT' && changed && (
        <p className={styles.note}>The lease changed after it was sent.</p>
      )}
      {kind === 'PDF_PENDING' && <p className={styles.note}>Preparing the signed PDF…</p>}
      {kind === 'PDF_FAILED' && (
        <p className={styles.note}>The signed PDF is not ready. All signatures are saved.</p>
      )}
      {listed && files.length > 0 && (
        <ul className={cx(signing.files, styles.signedFile)}>
          {files.map((file) => (
            <li key={file.id}>
              <span>{file.name}</span>
              <FileLinks {...file} />
            </li>
          ))}
        </ul>
      )}
      <div className={styles.cardActions}>
        {actions.map((action, index) => (
          <div key={index}>{action}</div>
        ))}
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
  files,
  signers,
  documentsHref,
  children,
}: {
  paper: LeasePaper | null;
  /** The lease as it was uploaded, where that is all there is of it. */
  files: LeaseFile[];
  signers: SheetSigner[];
  documentsHref: string;
  /** The cards beside it. */
  children: ReactNode;
}) {
  return (
    <div className={styles.agreement}>
      <div className={styles.beside}>{children}</div>
      <div
        className={cx(styles.paperCol, (paper || files.length > 0) && styles.desk)}
        role="region"
        aria-label="Lease agreement"
      >
        {paper ? (
          <Paper paper={paper} signers={signers} />
        ) : files.length > 0 ? (
          <LeasePapers files={files} />
        ) : (
          <div className={cx('card', styles.noPaper)}>
            <p>No lease wording here.</p>
            <Link className="btn btn-secondary btn-sm" href={documentsHref}>
              Lease documents
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}
