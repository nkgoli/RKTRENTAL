import Link from 'next/link';
import { homeKind } from '@/components/art/HomeArt';
import { HouseRocket } from '@/components/art/HouseRocket';
import { Alert } from '@/components/ui/Feedback';
import { EmptyState } from '@/components/RouteStates';
import { requireTenantRole } from '@/lib/auth/access';
import { loadFormerHome, loadTenantHome } from '@/lib/tenant-portal';
import { dayLabel, formatUsd, type TenantPayView } from '@/lib/tenant-pay';

import styles from '../portal.module.css';
import { PortalIcon } from './PortalIcon';
import { RenewalNotice } from './RenewalNotice';
import { PortalTitle } from '../_components/PortalTitle';
import { RepairRequestCard } from '../_components/RepairRequestCard';

export const dynamic = 'force-dynamic';

function RentHero({ pay }: { pay: TenantPayView }) {
  const due = pay.amountDue;
  const settled = due.totalDueCents <= 0;
  const arriving = due.pendingCents > 0;
  return (
    <section className={styles.rentHero} aria-labelledby="rent-due">
      <p id="rent-due" className="eyebrow">
        {pay.over
          ? 'Balance'
          : settled
            ? 'Rent'
            : `Rent due ${due.dueDate ? dayLabel(due.dueDate, new Date()) : ''}`}
      </p>
      <div className={styles.paymentRow}>
        <div className={`amount ${settled ? styles.settled : ''}`}>
          {!settled ? formatUsd(due.totalDueCents) : arriving ? 'On its way' : 'All paid up'}
        </div>
        {!settled && (
          <Link className="btn btn-primary btn-block" href="/pay">
            Pay now <PortalIcon name="arrow" />
          </Link>
        )}
        {settled && (
          <Link href="/pay" className="btn btn-primary btn-block">
            View receipts
          </Link>
        )}
      </div>
      {pay.hadAutopay && <p className={styles.heroNote}>Autopay isn&rsquo;t available.</p>}
      {arriving && <p>{formatUsd(due.pendingCents)} bank payment pending.</p>}
      {pay.alsoDueCents > 0 && <p>Another {formatUsd(pay.alsoDueCents)} is due after this.</p>}
      {/* Nothing owed is worth a fly-past. */}
      {settled && !arriving && <HouseRocket flying className={styles.flyPast} />}
    </section>
  );
}

export default async function TenantHomePage() {
  const session = await requireTenantRole();
  const view = await loadTenantHome(session);
  const [firstName] = (view?.tenantName ?? session.name ?? '').split(' ');
  const welcome = firstName ? `Welcome home, ${firstName}` : 'Welcome home';

  if (!view) {
    const former = await loadFormerHome(session);
    if (former)
      return (
        <div className={styles.homeLease}>
          <PortalTitle
            title={firstName ? `Hello, ${firstName}` : 'Hello'}
            detail={former.premises}
            home={{ seed: former.property.id, kind: homeKind(former.property.units) }}
          />
          <RentHero pay={former.pay} />
          <nav className={styles.quickActions} aria-label="Your papers">
            <Link className="tile" href={`/lease?lease=${former.leaseId}`} data-hue="blue">
              <span className="tile-icon">
                <PortalIcon name="lease" />
              </span>
              My lease
            </Link>
            <Link
              className="tile"
              href={`/lease?lease=${former.leaseId}#documents`}
              data-hue="aqua"
            >
              <span className="tile-icon">
                <PortalIcon name="folder" />
              </span>
              Documents
            </Link>
          </nav>
        </div>
      );
    return (
      <div className={styles.homeLease}>
        <PortalTitle title={welcome} icon="home" />
        <EmptyState scene="tenants" title="No active lease yet" action="Check again" href="/home" />
      </div>
    );
  }

  const repair = view.openRepair;

  return (
    <div className={`${styles.homeLease} ${styles.homeGrid}`}>
      <PortalTitle
        title={welcome}
        detail={view.premises}
        home={{ seed: view.property.id, kind: homeKind(view.property.units) }}
      />

      <div className={styles.homePrimary}>
        <RentHero pay={view.pay} />

        <section aria-labelledby="quick-actions">
          <h2 id="quick-actions" style={{ fontSize: 'var(--rr-h3)', marginBottom: 8 }}>
            Quick actions
          </h2>
          <div className={styles.quickActions}>
            <Link className="tile" href="/lease" data-hue="blue">
              <span className="tile-icon">
                <PortalIcon name="lease" />
              </span>
              My lease
            </Link>
            <Link className="tile" href="/repairs" data-hue="sun">
              <span className="tile-icon">
                <PortalIcon name="repair" />
              </span>
              Request repair
            </Link>
            <Link className="tile" href="/lease#documents" data-hue="aqua">
              <span className="tile-icon">
                <PortalIcon name="folder" />
              </span>
              Documents
            </Link>
          </div>
        </section>

        {view.notice?.kind === 'renewal' && (
          <RenewalNotice
            notice={view.notice}
            storageKey={`renewal:${view.leaseId}:${view.term.end.toISOString()}`}
            contactEmail={view.managerEmail}
            managerName={view.managerName}
          />
        )}
        {view.notice?.kind === 'move-out' && (
          <Alert tone="warning">
            <p>
              <strong>{view.notice.title}</strong>
              <br />
              <span className="muted">{view.notice.body}</span>
            </p>
          </Alert>
        )}
      </div>

      <div className={styles.homeSecondary}>
        {repair && (
          <section aria-labelledby="open-repair">
            <h2 id="open-repair" style={{ fontSize: 18, marginBottom: 8 }}>
              Open repair request
            </h2>
            <RepairRequestCard
              request={repair}
              action={<Link href="/repairs">View request →</Link>}
            />
          </section>
        )}

        <section aria-labelledby="announcements">
          <h2 id="announcements" style={{ fontSize: 'var(--rr-h3)', marginBottom: 8 }}>
            Announcements
          </h2>
          {view.activity.length === 0 ? (
            <p className={styles.emptyNote}>No announcements yet.</p>
          ) : (
            // One compact line per item: what happened, then amount and date.
            <ul className={styles.activity}>
              {view.activity.slice(0, 4).map((item) => (
                <li key={item.id}>
                  <span className={styles.activityMark} data-tone={item.tone} aria-hidden="true">
                    {item.tone === 'success' ? '\u2713' : item.tone === 'warning' ? '!' : '\u2026'}
                  </span>
                  <strong>{item.title}</strong>
                  <span className={styles.activityDetail}>{item.detail}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
