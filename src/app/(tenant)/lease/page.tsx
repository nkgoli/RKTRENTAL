import { LeaseAgreementList, leaseAgreements } from '@/components/lease-signing/LeaseAgreementList';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Hue } from '@/components/art/hues';
import { Glyph, type GlyphName } from '@/components/lease-builder/icons';
import { Badge } from '@/components/ui/Badge';
import { EmptyState } from '@/components/RouteStates';
import { requireTenantRole } from '@/lib/auth/access';
import { formatUsd } from '@/lib/ledger/core';
import { formatBytes, formatDate } from '@/lib/properties/format';
import { hasEnded, hasStarted } from '@/lib/leases/current';
import { statusLabel } from '@/lib/leases/format';
import { canPreview, daysToGo, fileBadge, loadTenantLease } from '@/lib/tenant-portal';
import { TenantPhoto } from '../TenantPhoto';
import { PortalTitle } from '../_components/PortalTitle';
import { PortalIcon } from '../home/PortalIcon';
import styles from '../portal.module.css';

export const dynamic = 'force-dynamic';

function Fact({
  label,
  icon,
  hue,
  children,
}: {
  label: string;
  icon: GlyphName;
  hue: Hue;
  children: ReactNode;
}) {
  return (
    <div data-hue={hue}>
      <dt>
        <span aria-hidden="true">
          <Glyph name={icon} />
        </span>
        {label}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

export default async function TenantLeasePage({
  searchParams,
}: {
  searchParams?: Promise<{ lease?: string }>;
}) {
  const session = await requireTenantRole();
  const selected = (await searchParams)?.lease;
  const [view, leases] = await Promise.all([
    loadTenantLease(session, { leaseId: selected }),
    leaseAgreements(session),
  ]);
  const toSign = leases.filter(({ state }) => state?.open);
  const others = leases.filter(({ lease, state }) => !state?.open && lease.id !== view?.leaseId);
  const list = (rows: typeof leases) => (
    <LeaseAgreementList rows={rows} tenantPortal currentLeaseId={view?.leaseId} />
  );

  if (!view) {
    return (
      <div className={styles.homeLease}>
        <PortalTitle title="Your lease" icon="leases" />
        {leases.length > 0 && list([...toSign, ...others])}
        <EmptyState scene="leases" title="No active lease yet" action="Check again" href="/lease" />
      </div>
    );
  }

  const today = new Date();
  const { term, over } = view;
  const outsideTerm =
    !over &&
    (!hasStarted({ startDate: term.start }, today) ||
      (!term.monthToMonth && hasEnded({ endDate: term.end }, today)));
  const signed = leases.some(({ lease, state }) => {
    return lease.id === view.leaseId && !state?.open && state?.action;
  });
  const household = [...view.coTenants, ...view.occupants.filter((n) => n !== view.tenantName)];

  return (
    <div className={styles.homeLease}>
      <PortalTitle
        title="Your lease"
        detail={`${view.premises} · Managed by ${view.managerName}`}
        icon="leases"
      />

      {toSign.length > 0 && list(toSign)}
      <section id="overview" aria-labelledby="current-lease">
        <div className={styles.factsHead}>
          <h2 id="current-lease">
            {over
              ? 'Past lease'
              : selected
                ? 'Selected lease'
                : outsideTerm
                  ? 'Lease on file'
                  : 'Current lease'}
          </h2>
          <Badge tone={view.status === 'ACTIVE' ? 'success' : 'neutral'}>
            {outsideTerm ? 'Record status · ' : ''}
            {statusLabel(view.status)}
          </Badge>
          {signed && <Link href={`/sign/leases/${view.leaseId}`}>View signed lease</Link>}
        </div>
        <dl className={styles.facts}>
          <Fact label="Rent" icon="cash" hue="mint">
            {formatUsd(view.monthlyRentCents)} <small>/ month</small>
          </Fact>
          <Fact label="Term" icon="calendar" hue="grape">
            {term.monthToMonth ? (
              <>
                Month to month <small>from {formatDate(term.start)}</small>
              </>
            ) : (
              <>
                <time>{formatDate(term.start)} –</time> <time>{formatDate(term.end)}</time>
              </>
            )}
            {view.notice?.kind === 'renewal' && <small>{daysToGo(today, term.end)}</small>}
          </Fact>
          <Fact label="Deposit" icon="lock" hue="aqua">
            {formatUsd(view.depositCents)} {!over && <small>held</small>}
          </Fact>
          {!over && (
            <Fact label="Autopay" icon="bolt" hue="blue">
              {view.autopayOn ? 'On' : <Link href="/pay">Set up in Pay</Link>}
            </Fact>
          )}
          {household.length > 0 && (
            <Fact label="Occupants" icon="people" hue="pink">
              {[view.tenantName, ...household].join(', ')}
            </Fact>
          )}
          {view.notice?.kind === 'move-out' && (
            <>
              <Fact label="Notice given" icon="flag" hue="sun">
                {formatDate(view.notice.noticeGivenAt)}
              </Fact>
              <Fact label="Move-out" icon="calendar" hue="sun">
                {formatDate(view.notice.moveOutDate)}
              </Fact>
            </>
          )}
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

      {others.length > 0 && (
        <section aria-labelledby="other-leases">
          <h2 id="other-leases" style={{ fontSize: 'var(--rr-h3)', marginBottom: 8 }}>
            Other leases
          </h2>
          {list(others)}
        </section>
      )}
    </div>
  );
}
