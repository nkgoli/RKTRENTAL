import type { CSSProperties } from 'react';
import Link from 'next/link';
import { HomeArt, homeKind } from '@/components/art/HomeArt';
import { hueOf } from '@/components/art/hues';
import { Icon } from '@/components/shell/Icons';
import type { IconName } from '@/components/shell/nav';
import { loadDashboardView, initialsOf } from '@/components/dashboard/assemble';
import { CollectionChart, CollectionRangeChips } from '@/components/dashboard/CollectionChart';
import { HomeHeader } from '@/components/dashboard/HomeHeader';
import { Avatar, Badge, Dots, type BadgeTone } from '@/components/ui';
import { SummaryBand } from '@/components/ui/SummaryBand';
import { collectionRangeFrom, EXPIRING_WINDOW_DAYS } from '@/lib/dashboard/queries';
import { requireManagerRole } from '@/lib/auth/access';
import { emailTrouble } from '@/lib/notifications/history';
import { ensureRentCharges, formatUsd, percentPaid } from '@/lib/ledger';
import styles from './dashboard.module.css';

export const dynamic = 'force-dynamic';

const dateFmt = (date: Date, opts: Intl.DateTimeFormatOptions) =>
  date.toLocaleDateString('en-US', { ...opts, timeZone: 'UTC' });
const shortDate = (date: Date) => dateFmt(date, { month: 'short', day: 'numeric' });
const fullDate = (date: Date) => dateFmt(date, { month: 'short', day: 'numeric', year: 'numeric' });
const plural = (count: number, one: string, many = `${one}s`) =>
  `${count} ${count === 1 ? one : many}`;
const wholeUsd = (cents: number) =>
  (cents / 100).toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: cents % 100 ? 2 : 0,
  });

/** Application activity uses the Applications page's own status words. */
const activityStatus: Record<string, { label: string; tone: BadgeTone; title?: string }> = {
  Submitted: { label: 'Awaiting consent', tone: 'neutral' },
  Screening: { label: 'Screening', tone: 'warning', title: 'Application in screening' },
  Review: { label: 'Ready', tone: 'success', title: 'Ready for decision' },
  Approved: { label: 'Approved', tone: 'success' },
  Declined: { label: 'Declined', tone: 'danger' },
  Paid: { label: 'Paid', tone: 'success' },
  Signed: { label: 'Signed', tone: 'success' },
};

const NeedTile = ({ icon }: { icon: IconName }) => (
  <span className={styles.needTile} aria-hidden="true">
    <Icon name={icon} />
  </span>
);

function listNames(names: string[]) {
  if (names.length <= 3) return names.join(', ');
  return `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const session = await requireManagerRole();
  const now = new Date();
  const range = collectionRangeFrom((await searchParams).range);
  // Idempotent, as on Payments: a new month has its rent here too, whichever page is opened first.
  await ensureRentCharges(session.organizationId, now);
  const [dashboard, trouble] = await Promise.all([
    loadDashboardView(session.organizationId, now, undefined, formatUsd, range),
    emailTrouble(session),
  ]);
  const { rentRoll, applicationCounts: apps, urgentRequest } = dashboard;
  const collectionPercent = percentPaid(rentRoll.paidCents, rentRoll.dueCents);
  const later =
    !rentRoll.openCount && rentRoll.dueCents > rentRoll.paidCents
      ? `${wholeUsd(rentRoll.dueCents - rentRoll.paidCents)} due later this month`
      : null;
  const needsCount =
    (rentRoll.lateCount ? 1 : 0) +
    (dashboard.openApplications ? 1 : 0) +
    (urgentRequest ? 1 : 0) +
    (trouble ? 1 : 0);
  const vacant = Math.max(0, dashboard.unitsTotal - dashboard.unitsOccupied);
  const appBreakdown = [
    apps.awaitingConsent && `${apps.awaitingConsent} awaiting consent`,
    apps.readyToScreen && `${apps.readyToScreen} to screen`,
    apps.screening && `${apps.screening} screening`,
    apps.ready && `${apps.ready} ready`,
  ].filter(Boolean);
  // Every count gets the width of the longest one, so that all bars end at the same place.
  const digits = Math.max(
    0,
    ...dashboard.properties.map((p) => `${p.occupied}${p.unitCount}`.length),
  );
  // Side by side, both lists share these rows, so that they line up.
  const renewals = dashboard.expiringLeases.slice(0, 5);
  const activity = dashboard.activity.slice(0, 5);
  const listRows = { '--rows': Math.max(1, renewals.length, activity.length) } as CSSProperties;

  return (
    <section className={styles.dashboard} aria-label="Manager dashboard">
      <HomeHeader
        firstName={(session.name ?? '').split(/\s+/)[0] ?? ''}
        propertyCount={dashboard.propertyCount}
        needsCount={needsCount}
        actions={[
          { label: 'View reports', href: '/returns', icon: 'arrow-right' },
          { label: 'Add property', href: '/properties?add=1', primary: true, icon: 'plus' },
        ]}
      />
      <SummaryBand
        label="Rent collection"
        eyebrow={`${dashboard.monthLabel} · Rent collection`}
        value={wholeUsd(rentRoll.paidCents)}
        detail={
          rentRoll.dueCents
            ? `collected of ${wholeUsd(rentRoll.dueCents)} due this month`
            : 'No rent is due this month'
        }
        progress={{
          label: `${collectionPercent}% collected`,
          value: collectionPercent,
          valueText: rentRoll.dueCents
            ? `${formatUsd(rentRoll.paidCents)} of ${formatUsd(rentRoll.dueCents)} collected`
            : 'No rent due this month',
        }}
        footer={
          <>
            {rentRoll.openCount ? (
              <span className="danger">
                <Dots
                  items={[
                    `${wholeUsd(rentRoll.openCents)} open across ${plural(rentRoll.openCount, 'lease')}`,
                    rentRoll.lateCount ? `${rentRoll.lateCount} late` : '',
                  ]}
                />
              </span>
            ) : (
              <span className="muted">{later ?? 'No open rent balances this month'}</span>
            )}
            <Link className="btn btn-primary btn-sm" href="/payments">
              <Icon name="arrow-right" />
              Open rent roll
            </Link>
          </>
        }
        stats={[
          {
            label: 'Occupancy',
            icon: 'properties',
            value: `${dashboard.occupancyPercent}%`,
            detail: `${dashboard.unitsOccupied} of ${dashboard.unitsTotal} units`,
            href: '/properties',
          },
          {
            icon: 'leases',
            label: `Expiring in ${EXPIRING_WINDOW_DAYS} days`,
            value: dashboard.expiringSoonCount,
            detail: `${dashboard.endingWithin60Count} within 60 days`,
            href: '/leases?tab=expiring',
          },
          {
            label: 'Open repairs',
            icon: 'maintenance',
            value: dashboard.openMaintenanceRequests,
            detail: `${dashboard.urgentMaintenanceRequests} urgent`,
            href: '/maintenance',
          },
        ]}
      />

      <div className={styles.mainRow}>
        <section className={`card ${styles.needs}`} aria-labelledby="needs-heading">
          <div className={styles.cardHead}>
            <h2 id="needs-heading">Needs you today</h2>
          </div>
          <div className={styles.needItem} data-hue="mint">
            <NeedTile icon="payments" />
            <p className={`eyebrow ${rentRoll.lateCount ? styles.danger : ''}`}>Late rent</p>
            {rentRoll.lateCount ? (
              <>
                <h3>
                  <Dots
                    items={[
                      `${plural(rentRoll.lateCount, 'lease')} late`,
                      wholeUsd(rentRoll.lateCents),
                    ]}
                  />
                </h3>
                <p className={styles.small}>{listNames(rentRoll.lateTenants)}</p>
                <Link className={styles.itemLink} href="/payments?filter=late">
                  Review late rent →
                </Link>
              </>
            ) : (
              <>
                <h3>No rent is late</h3>
                <p className={styles.small}>
                  {rentRoll.openCount
                    ? `${wholeUsd(rentRoll.openCents)} open, none past grace`
                    : (later ??
                      (rentRoll.dueCents ? 'All paid up this month' : 'No rent scheduled'))}
                </p>
                <Link className={styles.itemLink} href="/payments">
                  Open rent roll →
                </Link>
              </>
            )}
          </div>
          <div className={styles.needItem} data-hue="grape">
            <NeedTile icon="applications" />
            <p className="eyebrow">Leasing</p>
            <h3>{plural(dashboard.openApplications, 'open application')}</h3>
            {appBreakdown.length > 0 && (
              <p className={styles.small}>
                <Dots items={appBreakdown} />
              </p>
            )}
            <Link className={styles.itemLink} href="/applications">
              Review applicants →
            </Link>
          </div>
          <div className={styles.needItem} data-hue="sun">
            <NeedTile icon="maintenance" />
            <p className={`eyebrow ${urgentRequest ? styles.danger : ''}`}>
              {urgentRequest ? 'Urgent repair' : 'Repairs'}
            </p>
            {urgentRequest ? (
              <>
                <h3>
                  <Dots
                    items={[
                      urgentRequest.title,
                      urgentRequest.propertyName,
                      urgentRequest.unitLabel,
                    ]}
                  />
                </h3>
                <p className={styles.small}>
                  <Dots
                    items={[
                      `Opened ${shortDate(urgentRequest.createdAt)}`,
                      urgentRequest.assigned ? 'vendor assigned' : 'unassigned',
                    ]}
                  />
                </p>
                <Link
                  className={styles.itemLink}
                  href={`/maintenance/${encodeURIComponent(urgentRequest.id)}/edit`}
                >
                  {urgentRequest.assigned ? 'Open request →' : 'Assign a vendor →'}
                </Link>
              </>
            ) : (
              <>
                <h3>No urgent repairs</h3>
                <p className={styles.small}>
                  {plural(dashboard.openMaintenanceRequests, 'open request')}
                </p>
                <Link className={styles.itemLink} href="/maintenance">
                  Open maintenance →
                </Link>
              </>
            )}
          </div>
          {trouble && (
            <div className={styles.needItem} data-hue="coral">
              <NeedTile icon="bell" />
              <p className={`eyebrow ${styles.danger}`}>Automatic emails</p>
              <h3>{trouble}</h3>
              <Link className={styles.itemLink} href="/notifications/automatic">
                Open reminders →
              </Link>
            </div>
          )}
        </section>

        <section className={`card ${styles.history}`} aria-labelledby="history-heading">
          <div className={styles.cardHead}>
            <h2 id="history-heading">Collection history</h2>
            <CollectionRangeChips range={range} />
          </div>
          <CollectionChart months={dashboard.collection} />
        </section>
      </div>

      <section className="card" aria-labelledby="occupancy-heading">
        <div className={styles.cardHead}>
          <h2 id="occupancy-heading">Occupancy by property</h2>
          <Link className="section-link" href="/properties">
            All properties →
          </Link>
        </div>
        {dashboard.properties.length ? (
          <ul
            className={styles.occupancy}
            style={{ '--count-width': `${digits + 2.6}ch` } as CSSProperties}
          >
            {dashboard.properties.map((property) => (
              <li key={property.id} data-hue={hueOf(property.id)}>
                <Link href={`/properties/${property.id}`}>
                  <HomeArt
                    className={styles.home}
                    seed={property.id}
                    kind={homeKind(property.unitCount)}
                  />
                  <span className={styles.propertyName}>{property.name}</span>
                  <span
                    className={styles.bar}
                    role="meter"
                    aria-label={`${property.name} occupancy`}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={property.occupancyPercent}
                  >
                    <span style={{ width: `${property.occupancyPercent}%` }} />
                  </span>
                  <span className={styles.count}>
                    {property.occupied} of {property.unitCount}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>
            No properties yet. <Link href="/properties?add=1">Add your first property</Link>.
          </p>
        )}
        {dashboard.properties.length > 0 && (
          <p className={styles.caption}>
            {vacant ? plural(vacant, 'vacant unit') : 'All units occupied'}
          </p>
        )}
      </section>

      <div className={styles.listRow} style={listRows}>
        <section className={`card ${styles.list}`} aria-labelledby="renewals-heading">
          <div className={styles.cardHead}>
            <h2 id="renewals-heading">Renewals ahead</h2>
            <Link
              className="section-link"
              href="/leases?tab=expiring"
              aria-label={`All leases ending within ${EXPIRING_WINDOW_DAYS} days`}
            >
              All leases →
            </Link>
          </div>
          {renewals.length ? (
            <ul className={styles.rows}>
              {renewals.map((lease) => (
                <li key={lease.id}>
                  <Avatar initials={initialsOf(lease.tenantName)} size="sm" />
                  <span className={styles.rowBody}>
                    <Link className={styles.rowTitle} href={`/leases/${lease.id}`}>
                      {lease.tenantName}
                    </Link>
                    <small>
                      <Dots
                        items={[
                          <Link key="property" href={`/properties/${lease.propertyId}`}>
                            {lease.propertyName}
                          </Link>,
                          <Link
                            key="unit"
                            href={`/properties/${lease.propertyId}/units/${lease.unitId}`}
                          >
                            {lease.unitLabel}
                          </Link>,
                          formatUsd(lease.rentCents).replace(/\.00$/, ''),
                        ]}
                      />
                    </small>
                  </span>
                  {lease.daysUntil < 0 ? (
                    <Badge tone="danger">Ended {shortDate(lease.endDate)}</Badge>
                  ) : (
                    <span
                      aria-label={`Lease ends ${fullDate(lease.endDate)}, ${
                        lease.daysUntil ? `in ${plural(lease.daysUntil, 'day')}` : 'today'
                      }`}
                    >
                      <Badge tone={lease.daysUntil < 60 ? 'warning' : 'info'}>
                        {lease.daysUntil
                          ? `${shortDate(lease.endDate)} · ${plural(lease.daysUntil, 'day')}`
                          : 'Ends today'}
                      </Badge>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.empty}>
              No active leases end in the next {EXPIRING_WINDOW_DAYS} days.
            </p>
          )}
        </section>

        <section className={`card ${styles.list}`} aria-labelledby="activity-heading">
          <div className={styles.cardHead}>
            <h2 id="activity-heading">Recent activity</h2>
            <Link className="section-link" href="/payments">
              View payments →
            </Link>
          </div>
          {activity.length ? (
            <ul className={styles.rows}>
              {activity.map((item) => {
                const status = activityStatus[item.status] ?? {
                  label: item.status,
                  tone: item.tone === 'success' ? 'success' : 'info',
                };
                return (
                  <li key={item.id}>
                    <Avatar
                      initials={initialsOf(
                        /^[A-Za-z]/.test(item.description) ? item.description : item.title,
                      )}
                      size="sm"
                    />
                    <span className={styles.rowBody}>
                      <Link className={styles.rowTitle} href={item.href}>
                        {status.title ?? item.title}
                      </Link>
                      <small>
                        <Dots
                          items={[
                            item.description,
                            item.propertyName,
                            item.unitLabel,
                            shortDate(item.happenedAt),
                          ]}
                        />
                      </small>
                    </span>
                    <Badge tone={status.tone}>{status.label}</Badge>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={styles.empty}>No recent activity.</p>
          )}
        </section>
      </div>
    </section>
  );
}
