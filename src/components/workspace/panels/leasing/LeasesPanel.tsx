import Link from 'next/link';
import { Avatar, Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { RowMenu } from '@/components/ui/RowMenu';
import { NoticeToast } from '@/components/ui/Toast';
import { DeleteDraftButton } from '@/components/lease-create/DeleteDraftButton';
import { draftNotice } from '@/components/lease-create/draft-notice';
import { draftRenewalSources } from '@/lib/lease-create/delete-draft';
import { Pagination, pageFrom, paginate } from '@/components/ui/Pagination';
import { hasEnded, hasStarted, isPastLease, nextLeases } from '@/lib/leases/current';
import { leaseName, listedTerm, signLabel, statusLabel } from '@/lib/leases/format';
import { leasesDb, type LeaseListItem } from '@/lib/leases/queries';
import { formatMoney, initials, unitName } from '@/lib/properties/format';
import { scopeQuery, type ScopeFilter } from '@/lib/workspace/scope';
import { withUnit } from './scope';
import styles from './leasing.module.css';
import ux from './leases-ux.module.css';

type Section = {
  key: 'current' | 'upcoming' | 'drafts' | 'past';
  title: string;
  leases: LeaseListItem[];
  empty: string;
};

function LeaseCard({
  lease,
  section,
  followed,
  showUnit,
  scope,
  renewal = false,
  openEnded,
}: {
  lease: LeaseListItem;
  section: Section['key'];
  /** The next lease for this home is already set up. */
  followed: boolean;
  showUnit: boolean;
  scope: ScopeFilter;
  renewal?: boolean;
  /** Month to month: its end date is only how far rent is charged. */
  openEnded: boolean;
}) {
  const now = new Date();
  const name = leaseName(lease);
  const unit = lease.unit.isImplicit ? 'Whole property' : unitName(lease.unit.number);
  const context = new URLSearchParams({ propertyId: lease.unit.property.id });
  if (scope.unitId) context.set('unitId', scope.unitId);
  const href = `/leases/${lease.id}?${context}`;
  const setupContext = new URLSearchParams(context);
  setupContext.set('property', lease.unit.property.id);
  if (scope.unitId) setupContext.set('unit', scope.unitId);
  return (
    <li className={`${styles.leaseCard} row-link`} data-lease={lease.id}>
      <Avatar initials={initials(name)} size="sm" />
      <div className={styles.leaseMain}>
        <strong>
          <Link
            className="row-anchor"
            href={
              lease.status === 'DRAFT'
                ? `/leases/new?${setupContext}&draft=${encodeURIComponent(lease.id)}`
                : href
            }
          >
            {name}
          </Link>
        </strong>
        <small>
          {showUnit && `${unit} · `}
          {listedTerm(lease, openEnded)} · {formatMoney(Number(lease.monthlyRent))}/mo
        </small>
      </div>
      <div className={styles.leaseStatus}>
        <Badge
          tone={section === 'current' ? 'success' : section === 'upcoming' ? 'info' : 'neutral'}
        >
          {section === 'upcoming'
            ? 'Upcoming'
            : statusLabel(section === 'past' && lease.status === 'ACTIVE' ? 'ENDED' : lease.status)}
        </Badge>
        {lease.status === 'ACTIVE' && section !== 'past' && lease.eSignStatus !== 'SIGNED' && (
          <small className="muted">{signLabel(lease.eSignStatus)}</small>
        )}
      </div>
      <div className={styles.leaseActions}>
        {lease.status === 'DRAFT' ? (
          <Button
            href={`/leases/new?${setupContext}&draft=${encodeURIComponent(lease.id)}`}
            size="sm"
            variant="primary"
          >
            Continue setup
          </Button>
        ) : null}
        {lease.status === 'DRAFT' && !lease._count.agreements && (
          <DeleteDraftButton
            leaseId={lease.id}
            placeLabel={`${lease.unit.property.name}${lease.unit.isImplicit ? '' : ` · ${unitName(lease.unit.number)}`}`}
            tenantName={lease.tenants.length ? name : undefined}
            renewal={renewal}
            returnTo={scope.unitId ? 'unit' : 'property'}
            text="Delete"
          />
        )}
        {lease.status === 'ACTIVE' &&
          !followed &&
          (!hasEnded(lease, now) && lease.endDate.getTime() - now.getTime() <= 90 * 86400000 ? (
            <Button
              href={`/leases/new?${setupContext}&renew=${encodeURIComponent(lease.id)}`}
              size="sm"
              variant="ghost"
            >
              Renew
            </Button>
          ) : (
            <RowMenu label={`More actions for ${name}`}>
              <Link href={`/leases/new?${setupContext}&renew=${encodeURIComponent(lease.id)}`}>
                Prepare renewal
              </Link>
            </RowMenu>
          ))}
      </div>
    </li>
  );
}

/** Leases for one property or unit as Current, Upcoming, Drafts and Past; cards open the lease. */
export async function LeasesPanel({
  organizationId,
  scope,
  page,
  notice,
}: {
  organizationId: string;
  scope: ScopeFilter;
  page?: string;
  /** `?notice=` from the URL; draft deletion leaves one here. */
  notice?: string;
}) {
  const portfolio = leasesDb(organizationId);
  const { leases } = await portfolio.list(scope);
  const [renewals, openEnded] = await Promise.all([
    draftRenewalSources(
      organizationId,
      leases.filter((l) => l.status === 'DRAFT').map((l) => l.id),
    ),
    portfolio.openEnded(leases.map((l) => l.id)),
  ]);
  const toast = draftNotice(notice);
  const setupContext = scopeQuery(scope);
  if (scope.propertyId) setupContext.set('property', scope.propertyId);
  if (scope.unitId) setupContext.set('unit', scope.unitId);
  const newLease = `/leases/new?${setupContext}`;
  const byStart = (a: LeaseListItem, b: LeaseListItem) =>
    b.startDate.getTime() - a.startDate.getTime();
  const now = new Date();
  const next = nextLeases(leases);
  const isPast = (l: LeaseListItem) => isPastLease(l, next.get(l.id), now);
  const active = leases.filter((l) => l.status === 'ACTIVE' && !isPast(l)).sort(byStart);
  const upcoming = active.filter((l) => !hasStarted(l, now));
  const past = leases.filter(isPast).sort(byStart);
  const sections: Section[] = [
    {
      key: 'current',
      title: 'Current',
      leases: active.filter((l) => hasStarted(l, now)),
      empty: 'No current lease.',
    },
    ...(upcoming.length
      ? [{ key: 'upcoming' as const, title: 'Upcoming', leases: upcoming, empty: '' }]
      : []),
    {
      key: 'drafts',
      title: 'Drafts',
      leases: leases.filter((l) => l.status === 'DRAFT').sort(byStart),
      empty: 'No drafts in progress.',
    },
    {
      key: 'past',
      title: 'Past',
      leases: past,
      empty: 'No past leases.',
    },
  ];
  const showUnit = !scope.unitId;
  // Past leases pile up over the years; page them like every other long list.
  const pastPage = pageFrom(page, past.length);
  const pastHref = (n: number) =>
    withUnit(
      `/properties/${scope.propertyId}/leases`,
      scope.unitId,
      n > 1 ? { page: String(n) } : {},
    );

  return (
    <section className={`${styles.panel} ${ux.panel}`} aria-label="Leases">
      {toast && <NoticeToast message={toast} tone="success" />}
      {/* Each section heading carries its own count. */}
      <div className={styles.pageHeader}>
        <h2>Leases</h2>
        <div className={ux.actions}>
          <Button href="/leases/templates" variant="ghost" size="sm">
            Lease templates
          </Button>
          <Button href={newLease} variant="primary" size="sm">
            Set up lease
          </Button>
        </div>
      </div>
      {leases.length === 0 && (
        <div className={`card ${styles.emptyCard}`}>
          <strong>No leases yet</strong>
        </div>
      )}
      {leases.length > 0 &&
        sections.map((section) => (
          <div
            key={section.key}
            className={styles.leaseSection}
            aria-label={`${section.title} leases`}
          >
            <h3>
              {section.title} <span className="muted">{section.leases.length}</span>
            </h3>
            {section.leases.length === 0 ? (
              <p className={styles.sectionEmpty}>{section.empty}</p>
            ) : (
              <div className="card flush">
                <ul className={styles.leaseList}>
                  {(section.key === 'past' ? paginate(past, pastPage) : section.leases).map(
                    (lease) => (
                      <LeaseCard
                        key={lease.id}
                        lease={lease}
                        section={section.key}
                        followed={next.has(lease.id)}
                        showUnit={showUnit}
                        scope={scope}
                        renewal={renewals.has(lease.id)}
                        openEnded={openEnded.has(lease.id)}
                      />
                    ),
                  )}
                </ul>
                {section.key === 'past' && (
                  <Pagination
                    page={pastPage}
                    total={past.length}
                    noun="past leases"
                    href={pastHref}
                  />
                )}
              </div>
            )}
          </div>
        ))}
    </section>
  );
}
