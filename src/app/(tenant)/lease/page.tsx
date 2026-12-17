import { LeaseAgreementList } from '@/components/lease-signing/LeaseAgreementList';
import Link from 'next/link';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/RouteStates';
import { requireTenantRole } from '@/lib/auth/access';
import { formatUsd } from '@/lib/ledger/core';
import { formatBytes, formatDate } from '@/lib/properties/format';
import { statusLabel } from '@/lib/leases/format';
import { canPreview, fileBadge, loadTenantLease } from '@/lib/tenant-portal';
import { TenantPhoto } from '../TenantPhoto';
import { PortalIcon } from '../home/PortalIcon';
import styles from '../portal.module.css';

export const dynamic = 'force-dynamic';

export default async function TenantLeasePage({
  searchParams,
}: {
  searchParams?: Promise<{ lease?: string }>;
}) {
  const session = await requireTenantRole();
  const selected = (await searchParams)?.lease;
  const view = await loadTenantLease(session, { leaseId: selected });
  // The lease shown below needs no "View documents" link in its own agreement row.
  const agreements = await LeaseAgreementList({
    session,
    tenantPortal: true,
    currentLeaseId: view?.leaseId,
  });

  if (!view) {
    return (
      <div className={styles.homeLease}>
        <h1 style={{ fontSize: 'var(--rr-h1)' }}>Your lease</h1>
        {agreements}
        <EmptyState
          title="No active lease yet"
          description="Your property manager will add it here."
          action="Check again"
          href="/lease"
        />
      </div>
    );
  }

  const today = new Date();
  const outsideTerm = today < view.term.start || today > view.term.end;
  const others = [...view.coTenants, ...view.occupants.filter((n) => n !== view.tenantName)];

  return (
    <div className={styles.homeLease}>
      <div>
        <h1 style={{ fontSize: 'var(--rr-h1)' }}>Your lease</h1>
        <p className={styles.subline}>
          {view.premises} · Managed by {view.managerName}
        </p>
      </div>

      {/* Signing lives in the agreements list: it offers Review & sign only once one is sent. */}
      {agreements}
      <section
        className={`card ${styles.currentLease}`}
        id="overview"
        aria-labelledby="current-lease"
      >
        <div className="card-header">
          <h2 id="current-lease" style={{ fontSize: 18 }}>
            {selected ? 'Selected lease' : outsideTerm ? 'Lease on file' : 'Current lease'}
          </h2>
          <Badge tone={view.status === 'ACTIVE' ? 'success' : 'neutral'}>
            {outsideTerm ? 'Record status · ' : ''}
            {statusLabel(view.status)}
          </Badge>
        </div>
        <dl className="kv" style={{ gridTemplateColumns: '88px minmax(0, 1fr)' }}>
          {others.length > 0 && (
            <>
              <dt>Occupants</dt>
              <dd>{[view.tenantName, ...others].join(', ')}</dd>
            </>
          )}
          <dt>Term</dt>
          <dd>
            {formatDate(view.term.start)} – {formatDate(view.term.end)}
            {view.notice?.kind === 'renewal' && (
              <small className="muted" style={{ display: 'block', marginTop: 4 }}>
                Renewal pending
              </small>
            )}
          </dd>
          <dt>Rent</dt>
          <dd>{formatUsd(view.monthlyRentCents)} / month</dd>
          <dt>Deposit</dt>
          <dd>{formatUsd(view.depositCents)} · Held</dd>
          {view.notice?.kind === 'move-out' && (
            <>
              <dt>Notice given</dt>
              <dd>{formatDate(view.notice.noticeGivenAt)}</dd>
              <dt>Move-out</dt>
              <dd>{formatDate(view.notice.moveOutDate)}</dd>
            </>
          )}
          <dt>Autopay</dt>
          <dd>
            {view.autopayOn ? (
              'On'
            ) : (
              <>
                Off — <Link href="/pay">set up in Pay</Link>
              </>
            )}
          </dd>
        </dl>
      </section>

      {view.notice?.kind === 'move-out' && (
        <section className="alert warning" role="status">
          <p>
            <strong>{view.notice.title}</strong>
            <br />
            {view.notice.body}
          </p>
        </section>
      )}

      <section
        className={`card ${styles.documents}`}
        id="documents"
        aria-labelledby="lease-documents"
      >
        <div className="card-header">
          <h2 id="lease-documents" style={{ fontSize: 18 }}>
            Lease &amp; documents
          </h2>
          {view.documents.length > 0 && (
            <span className="muted" style={{ fontSize: 13 }}>
              {view.documents.length} {view.documents.length === 1 ? 'file' : 'files'}
            </span>
          )}
        </div>
        {view.documents.length === 0 && <p className={styles.emptyNote}>No documents yet.</p>}
        {view.documents.map((doc) => {
          const badge = fileBadge(doc.mimeType);
          return (
            <div className={styles.document} key={doc.id}>
              <span className={styles.fileBadge}>
                {badge === 'doc' ? 'DOC' : badge.toUpperCase()}
              </span>
              <span className="file-meta">
                <strong>{doc.name}</strong>
                <small>
                  {formatDate(doc.createdAt)} · {formatBytes(doc.sizeBytes)}
                </small>
              </span>
              <span className={styles.documentActions}>
                {canPreview(doc.mimeType) && (
                  <a
                    className={`btn btn-ghost ${styles.fileAction}`}
                    href={doc.previewUrl}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={`Preview ${doc.name} (opens in a new tab)`}
                  >
                    <PortalIcon name="eye" />
                  </a>
                )}
                <a
                  className={`btn btn-ghost ${styles.fileAction}`}
                  href={doc.downloadUrl}
                  aria-label={`Download ${doc.name}`}
                >
                  <PortalIcon name="download" />
                </a>
              </span>
            </div>
          );
        })}
      </section>

      {view.photos.length > 0 && (
        <section id="photos" aria-labelledby="unit-photos">
          <h2 id="unit-photos" style={{ fontSize: 'var(--rr-h3)', marginBottom: 8 }}>
            Unit photos
          </h2>
          <div className={styles.photos}>
            {view.photos.map((photo) => (
              <TenantPhoto
                key={photo.id}
                src={photo.url}
                alt={photo.caption ?? photo.name}
                caption={photo.caption}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
