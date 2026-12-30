import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  Action,
  ActionGlyph,
  Badge,
  Card,
  CardHeader,
  Dots,
  Pagination,
  pageFrom,
  paginate,
} from '@/components/ui';
import { SummaryBand, type SummaryStat } from '@/components/ui/SummaryBand';
import { cx } from '@/components/ui/cx';
import { may, runsAll, type Member } from '@/lib/auth/areas';
import { callTo } from '@/lib/phone';
import { bedBath, formatDate, formatMoney, wholeDays } from '@/lib/properties/format';
import type { SavedOwner } from '@/lib/owners/service';
import type { OverviewSignals, PropertyDetail, UnitDetail } from '@/lib/properties/data';
import type { UnitInput } from '@/lib/properties/validation';
import { dateIn } from '@/lib/reader-day';
import { ChooseOwner } from '@/components/owners/ChooseOwner';
import { daysBetween, type Timeline } from '@/lib/workspace/timeline';
import type { PaymentsMonth } from '@/lib/workspace/timeline-data';
import { FactsCard, PropertyFactsCard } from './Facts';
import { LeaseTimeline } from './LeaseTimeline';
import { PlaceActions } from './PlaceActions';
import { AddUnitDialog } from '@/app/(manager)/properties/_components/AddUnitDialog';
import {
  activeUnits,
  expiringDetail,
  firstExpiring,
  leaseTerm,
  occupancyDetail,
  paymentsView,
  renewalDue,
  splitUnitsForPhone,
  timeLeft,
  unitName,
  unitStatusView,
  type OverviewUnit,
} from './overview-model';
import styles from './WorkspaceOverview.module.css';

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
const shortDate = (date: Date) =>
  date.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const applicantStatus: Record<string, string> = {
  SUBMITTED: 'submitted',
  SCREENING: 'in screening',
  REVIEW: 'in review',
};

function Arrow() {
  return <span aria-hidden="true">→</span>;
}

/** What a home is like, with what it is let for only where that is somebody's to know. */
function Facts({ who, unitId, facts }: { who: Member; unitId: string; facts: UnitInput }) {
  const rents = may(who, 'MONEY', 'LEASING');
  return (
    <FactsCard
      unitId={unitId}
      facts={rents ? facts : { ...facts, listedRent: null, marketRent: null }}
      rents={rents}
      edits={runsAll(who)}
    />
  );
}

/**
 * "Payments this month" summary band (Designs/redisgn): collected figure, due/outstanding detail,
 * an accessible meter and the overdue/reminder actions, with inset stats beside it.
 */
export function PaymentsSummary({
  payments,
  href,
  reminderHref,
  today = new Date(),
  stats,
}: {
  payments?: PaymentsMonth;
  href: string;
  reminderHref: string;
  today?: Date;
  stats?: SummaryStat[];
}) {
  const view = payments ? paymentsView(payments, today) : null;
  return (
    <SummaryBand
      label="Payments this month"
      eyebrow={view?.eyebrow ?? 'Payments this month'}
      value={view?.value ?? '—'}
      detail={view?.detail ?? 'Payment figures are not available right now.'}
      progress={
        view && payments?.hasCharges
          ? { label: view.meter, value: view.percent, valueText: `${view.percent}% collected` }
          : undefined
      }
      stats={stats}
      footer={
        <>
          {view && view.overdueCents > 0 && (
            <strong className={`danger ${styles.overdue}`}>
              {formatMoney(view.overdueCents / 100)} overdue to date
            </strong>
          )}
          <span className={`action-group ${styles.bandActions}`}>
            <Link className="btn btn-secondary btn-sm" href={href}>
              View payments
              <ActionGlyph name="arrow-right" />
            </Link>
            {view && view.overdueCents > 0 && (
              <Action
                icon="bell"
                text="Send reminder"
                label="Send payment reminder"
                tone="secondary"
                href={reminderHref}
              />
            )}
            <Action icon="history" label="Reminder history" href={`${reminderHref}&view=history`} />
          </span>
        </>
      }
    />
  );
}

/** The figures of somebody who doesn't keep the books: the first is the one that counts most. */
function Figures({ stats: [first, ...rest] }: { stats: SummaryStat[] }) {
  return (
    first && (
      <SummaryBand eyebrow={first.label} value={first.value} detail={first.detail} stats={rest} />
    )
  );
}

export type NextStep = {
  eyebrow: string;
  heading: string;
  detail?: string;
  linkLabel: string;
  href: string;
  /** Full-document navigation (the Returns report). */
  document?: boolean;
};

/** Rendered only when there is something to do; with nothing open the details card spans the row. */
function NextSteps({ steps, className }: { steps: NextStep[]; className?: string }) {
  return (
    <Card className={`${styles.nextSteps} ${className ?? ''}`} aria-labelledby="next-steps-title">
      <div className="card-header">
        <h3 className={styles.panelTitle} id="next-steps-title">
          <span className={styles.bell}>
            <ActionGlyph name="bell" />
          </span>
          Next steps
        </h3>
      </div>
      <ul className={styles.steps}>
        {steps.map((step) => (
          <li key={step.eyebrow}>
            <p className="eyebrow">{step.eyebrow}</p>
            <h4>
              <Dots items={step.heading} />
            </h4>
            {step.detail && (
              <p className={styles.stepDetail}>
                <Dots items={step.detail} />
              </p>
            )}
            <Link className={styles.stepLink} href={step.href}>
              {step.linkLabel}
              <Arrow />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  );
}

function initials(name: string) {
  return name
    .split(/\s+/)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

/** The unit's active lease term, from the unit record or the timeline's current segment. */
function termOf(unit: OverviewUnit, timeline?: Timeline) {
  const current = timeline?.rows
    .find((row) => row.unitId === unit.id)
    ?.segments.find((segment) => segment.kind === 'current');
  const start = unit.leaseStart ?? current?.start ?? null;
  const end = unit.monthly ? null : (unit.leaseEnd ?? current?.end ?? null);
  return { start, end };
}

function Configuration({
  unit,
  href,
  edits,
}: {
  unit: PropertyDetail['units'][number];
  href: string;
  edits: boolean;
}) {
  return (
    <Dots
      items={[
        unit.bedrooms == null && unit.bathrooms == null
          ? edits && (
              <Link key="add" href={href}>
                Add details
              </Link>
            )
          : bedBath(unit),
        unit.squareFeet && `${unit.squareFeet.toLocaleString('en-US')} sqft`,
      ]}
    />
  );
}

type UnitRowView = {
  unit: PropertyDetail['units'][number];
  href: string;
  rent: string;
  term: string;
  left: string;
  status: ReturnType<typeof unitStatusView>;
  applicants: string | null;
};

/** A tenant's name, which leads somebody who works with leases to their page. */
function TenantName({ tenant, links }: { tenant: { id: string; name: string }; links: boolean }) {
  return links ? <Link href={`/tenants/${tenant.id}`}>{tenant.name}</Link> : tenant.name;
}

function PhoneUnitRow({ row, today, who }: { row: UnitRowView; today: Date; who: Member }) {
  const { unit } = row;
  const days = unit.leaseEnd ? daysBetween(today, unit.leaseEnd) : null;
  const renewal = row.status.label === 'Renewal due' && days != null;
  return (
    <li className={styles.phoneRow}>
      <div>
        <p className={styles.phoneTitle}>
          <Link href={row.href}>{unitName(unit)}</Link>
          <span aria-hidden="true"> · </span>
          {unit.tenant ? (
            <TenantName tenant={unit.tenant} links={may(who, 'LEASING')} />
          ) : (
            <span>No tenant</span>
          )}
        </p>
        <p className={styles.caption}>
          <Dots
            items={[
              may(who, 'MONEY', 'LEASING') && row.rent,
              unit.tenant && unit.monthly
                ? 'month to month'
                : unit.tenant && unit.leaseEnd
                  ? `ends ${formatDate(unit.leaseEnd)}`
                  : row.applicants,
            ]}
          />
        </p>
      </div>
      <Badge tone={row.status.tone}>
        {renewal ? (days! <= 0 ? 'Ends today' : plural(days!, 'day')) : row.status.label}
      </Badge>
    </li>
  );
}

function PropertyUnits({
  who,
  property,
  page: pageParam,
  timeline,
  signals,
  today,
}: {
  who: Member;
  property: PropertyDetail;
  page?: string;
  timeline?: Timeline;
  signals?: OverviewSignals;
  today: Date;
}) {
  // Until when a home is let is for those who work with leases, what for also for the books.
  const [leasing, rents] = [may(who, 'LEASING'), may(who, 'LEASING', 'MONEY')];
  const all = activeUnits(property.units).map((unit) =>
    leasing ? unit : { ...unit, leaseStart: null, leaseEnd: null, monthly: null },
  );
  const page = pageFrom(pageParam, all.length);
  const view = (unit: PropertyDetail['units'][number]): UnitRowView => {
    const term = termOf(unit, timeline);
    const vacant = unit.status !== 'OCCUPIED';
    const apps = leasing ? signals?.applicants[unit.id] : undefined;
    const applicants = apps
      ? `${plural(apps.count, 'applicant')} · ${applicantStatus[apps.first.status] ?? 'open'}`
      : null;
    return {
      unit,
      href: `/properties/${property.id}?unit=${unit.id}`,
      rent:
        vacant && unit.rent == null
          ? unit.listedRent != null
            ? `${formatMoney(unit.listedRent)} asking`
            : 'No asking rent'
          : formatMoney(unit.rent ?? unit.listedRent),
      term: unit.monthly
        ? 'Month to month'
        : term.start && term.end
          ? leaseTerm(term.start, term.end)
          : vacant
            ? (applicants ?? 'No active lease')
            : 'Current lease',
      left: term.end ? timeLeft(term.end, today) : '—',
      status: unitStatusView({ ...unit, leaseEnd: term.end }, today),
      applicants,
    };
  };
  const rows = paginate(all, page).map(view);
  const { priority, rest } = splitUnitsForPhone(
    all.map((unit) => ({ ...unit, leaseEnd: termOf(unit, timeline).end })),
    today,
  );
  const byId = new Map(all.map((unit) => [unit.id, unit]));
  const phoneTop = (priority.length ? priority : rest.slice(0, 3)).map((u) =>
    view(byId.get(u.id)!),
  );
  const phoneRest = (priority.length ? rest : rest.slice(3)).map((u) => view(byId.get(u.id)!));

  const archived = runsAll(who) && !property.archived ? property.units.length - all.length : 0;
  return (
    <Card flush id="units" className={styles.units}>
      <div className="card-header">
        <h3>Units</h3>
        <div className={cx(styles.unitActions, archived > 0 && styles.manyActions)}>
          <div className={styles.unitLinks}>
            {archived > 0 && (
              <Link className={styles.stepLink} href="/properties/archived">
                {archived} archived
                <Arrow />
              </Link>
            )}
            {leasing && (
              <Link className={styles.stepLink} href={`/properties/${property.id}/leases`}>
                Lease history
                <Arrow />
              </Link>
            )}
          </div>
          {!property.archived && runsAll(who) && <AddUnitDialog propertyId={property.id} />}
        </div>
      </div>
      {all.length === 0 && <p className={`muted ${styles.phoneEmpty}`}>No units</p>}
      {all.length > 0 && (
        <div className={styles.phoneUnits}>
          <ul
            className={styles.phoneList}
            aria-label={priority.length ? 'Units needing attention' : 'Units'}
          >
            {phoneTop.map((row) => (
              <PhoneUnitRow key={row.unit.id} row={row} today={today} who={who} />
            ))}
          </ul>
          {phoneRest.length > 0 && (
            <details className={styles.disclosure}>
              <summary>{plural(phoneRest.length, 'more unit')}</summary>
              <ul className={styles.phoneList}>
                {phoneRest.map((row) => (
                  <PhoneUnitRow key={row.unit.id} row={row} today={today} who={who} />
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
      <div
        className={styles.tableWrap}
        role="region"
        aria-label="Property units table"
        tabIndex={0}
      >
        <table className={`table ${styles.striped}`} aria-label="Property units">
          <thead>
            <tr>
              <th scope="col">Unit</th>
              <th scope="col">Tenant</th>
              {rents && (
                <th scope="col" className="num">
                  Rent / month
                </th>
              )}
              {leasing && (
                <>
                  <th scope="col">Lease term</th>
                  <th scope="col" className={styles.left}>
                    Time left
                  </th>
                </>
              )}
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={3 + (rents ? 1 : 0) + (leasing ? 2 : 0)} className="muted">
                  No units
                </td>
              </tr>
            )}
            {rows.map((row) => (
              <tr key={row.unit.id}>
                <td>
                  <Link href={row.href} aria-label={`Open unit ${row.unit.number}`}>
                    <strong>{row.unit.isImplicit ? 'Whole property' : row.unit.number}</strong>
                  </Link>
                  <small className={styles.unitConfiguration}>
                    <Configuration unit={row.unit} href={row.href} edits={runsAll(who)} />
                  </small>
                </td>
                <td>
                  {row.unit.tenant ? (
                    <span className={styles.person}>
                      <span className={styles.personMark} aria-hidden="true">
                        {initials(row.unit.tenant.name)}
                      </span>
                      <TenantName tenant={row.unit.tenant} links={leasing} />
                    </span>
                  ) : (
                    <span className="muted">No tenant</span>
                  )}
                </td>
                {rents && <td className="num">{row.rent}</td>}
                {leasing && (
                  <>
                    <td className={cx(styles.term, row.unit.status !== 'OCCUPIED' && 'muted')}>
                      <Dots items={wholeDays(row.term)} />
                    </td>
                    <td className={styles.left}>{row.left}</td>
                  </>
                )}
                <td>
                  <Badge tone={row.status.tone}>{row.status.label}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.pagination}>
        <Pagination
          page={page}
          total={all.length}
          noun="units"
          href={(p) => `/properties/${property.id}?unitsPage=${p}#units`}
        />
      </div>
      {timeline && (
        <details className={`${styles.disclosure} ${styles.timelineDisclosure}`}>
          <summary>Lease timeline</summary>
          <LeaseTimeline timeline={timeline} propertyId={property.id} linkUnits />
        </details>
      )}
    </Card>
  );
}

/** Up to three live next steps: open repairs, expiring leases and vacancy. */
export function propertyNextSteps(
  who: Member,
  property: PropertyDetail,
  today: Date,
  signals?: OverviewSignals,
): NextStep[] {
  const base = `/properties/${property.id}`;
  const units = activeUnits(property.units);
  const steps: NextStep[] = [];
  const repairs = may(who, 'REPAIRS') && property.stats.openRepairs;
  if (repairs) {
    const first = signals?.repairs.first;
    const where = first ? [first.title, first.place].filter(Boolean).join(', ') : '';
    const urgent = signals?.repairs.urgent ?? 0;
    steps.push({
      eyebrow: 'Repairs',
      heading: plural(repairs, 'open repair'),
      detail: first ? (urgent ? `${urgent} urgent · ${where}` : where) : undefined,
      linkLabel: 'Open repairs',
      href: `${base}/maintenance`,
    });
  }
  if (!may(who, 'LEASING') || property.archived) return steps;
  const expiring = property.stats.expiringLeases;
  if (expiring) {
    const first = firstExpiring(units, today);
    steps.push({
      eyebrow: 'Renewals',
      heading: `${plural(expiring, 'lease')} expiring soon`,
      detail: first
        ? `${first.tenant?.name ?? 'No tenant'}, ${unitName(first)} · ${shortDate(first.leaseEnd)}`
        : undefined,
      linkLabel: 'Review leases',
      href: `${base}/leases`,
    });
  }
  const open = units
    .filter((unit) => unit.status !== 'OCCUPIED')
    .sort((a, b) => Number(b.status === 'VACANT') - Number(a.status === 'VACANT'));
  if (open.length) {
    const unit = open.find((candidate) => signals?.applicants[candidate.id]) ?? open[0];
    const apps = signals?.applicants[unit.id];
    const asking = unit.listedRent != null ? `${formatMoney(unit.listedRent)} asking` : 'vacant';
    const heading =
      open.length === 1 ? `${unitName(unit)} · ${asking}` : `${open.length} units not occupied`;
    const appDetail = apps
      ? `${plural(apps.count, 'applicant')} · ${applicantStatus[apps.first.status] ?? 'open'}`
      : 'No open applications';
    steps.push({
      eyebrow: 'Vacancy',
      heading,
      detail: open.length === 1 ? appDetail : `${unitName(unit)} · ${appDetail}`,
      ...(apps
        ? {
            linkLabel: 'Review applicants',
            href: `${base}/applications?unit=${encodeURIComponent(unit.id)}`,
          }
        : { linkLabel: 'Review pricing', href: `${base}/listing` }),
    });
  }
  return steps;
}

export function PropertyOverview({
  who,
  property,
  owners = [],
  timeline,
  payments,
  signals,
  unitsPage,
  notes,
}: {
  who: Member;
  property: PropertyDetail;
  owners?: SavedOwner[];
  timeline?: Timeline;
  payments?: PaymentsMonth;
  signals?: OverviewSignals;
  unitsPage?: string;
  /** What the team wrote down about it. */
  notes?: ReactNode;
}) {
  const today = timeline?.today ?? new Date();
  const live = activeUnits(property.units);
  const units = live.map((unit) => ({ ...unit, leaseEnd: termOf(unit, timeline).end }));
  const house = live.length === 1 && live[0].isImplicit ? live[0] : null;
  const steps = propertyNextSteps(who, property, today, signals);
  const base = `/properties/${property.id}`;
  const [money, leasing] = [may(who, 'MONEY'), may(who, 'LEASING')];
  const stats: SummaryStat[] = [
    {
      label: 'Occupancy',
      value: live.length ? `${Math.round((property.stats.occupied / live.length) * 100)}%` : '—',
      detail: occupancyDetail(units, property.stats.occupied),
    },
  ];
  if (leasing)
    stats.push({
      label: 'Leases expiring soon',
      value: property.stats.expiringLeases,
      detail: expiringDetail(firstExpiring(units, today)),
      href: `${base}/leases`,
    });

  return (
    <div className={styles.page}>
      <div className={styles.band}>
        {money ? (
          <PaymentsSummary
            payments={payments}
            today={today}
            href={`${base}/payments`}
            reminderHref={`/notifications?propertyId=${property.id}`}
            stats={stats}
          />
        ) : (
          <Figures stats={stats} />
        )}
      </div>
      {steps.length > 0 && <NextSteps steps={steps} className={styles.stepsArea} />}
      <div className={`${styles.detailsArea} ${steps.length ? '' : styles.detailsWide}`}>
        <PropertyFactsCard
          owner={
            leasing
              ? (property.owner?.name ??
                (runsAll(who) ? (
                  <ChooseOwner
                    property={{ id: property.id, name: property.name }}
                    owners={owners}
                  />
                ) : (
                  '—'
                )))
              : undefined
          }
          rentRoll={
            money || leasing ? `${formatMoney(property.stats.monthlyRent)} / month` : undefined
          }
          initial={{
            name: property.name,
            type: property.type,
            street: property.street,
            city: property.city,
            state: property.state,
            postalCode: property.postalCode,
            yearBuilt: property.yearBuilt,
            hasSharedLaundry: property.hasSharedLaundry,
            isFloodZone: property.isFloodZone,
          }}
          links={
            (money || leasing) && (
              <>
                {/* Same full-document navigation as the Returns tab. */}
                {money && (
                  <a className={styles.stepLink} href={`${base}/returns`}>
                    Returns
                    <Arrow />
                  </a>
                )}
                {leasing && (
                  <Link className={styles.stepLink} href={`${base}/listing`}>
                    Market rent
                    <Arrow />
                  </Link>
                )}
              </>
            )
          }
        />
      </div>
      <div className={styles.unitsArea}>
        {house ? (
          <>
            <Facts who={who} unitId={house.id} facts={house.facts} />
            {notes}
            {timeline && (
              <Card aria-label="Lease timeline">
                <CardHeader title="Lease timeline" />
                <LeaseTimeline timeline={timeline} propertyId={property.id} />
              </Card>
            )}
          </>
        ) : (
          <>
            <PropertyUnits
              who={who}
              property={property}
              page={unitsPage}
              timeline={timeline}
              signals={signals}
              today={today}
            />
            {notes}
          </>
        )}
      </div>
      {runsAll(who) && (
        <div className={styles.archiveArea}>
          <PlaceActions
            place={{ propertyId: property.id }}
            noun="property"
            name={property.name}
            archived={property.archived}
            after="/properties?notice=property-deleted"
          />
        </div>
      )}
    </div>
  );
}

/** It was put away, or its whole building was. Nobody can move in there. */
const isArchived = (unit: UnitDetail) => unit.status === 'ARCHIVED' || unit.property.archived;

function UnitLeaseSummary({ unit, who }: { unit: UnitDetail; who: Member }) {
  const current = unit.currentLease;
  const leasing = may(who, 'LEASING');
  if (!current) {
    return (
      <div className={styles.emptyLease}>
        <strong>No active lease on this unit.</strong>
        {leasing && !isArchived(unit) && (
          <Link className="btn btn-primary btn-sm" href={`/leases/new?unit=${unit.id}`}>
            Create lease
          </Link>
        )}
      </div>
    );
  }
  // Whoever works on neither the lease nor the rent wants to reach them.
  if (!may(who, 'LEASING', 'MONEY') && current.tenant) {
    const { name, phone, email } = current.tenant;
    return (
      <dl className={styles.detailsList}>
        <div>
          <dt>Name</dt>
          <dd>{name}</dd>
        </div>
        {phone && (
          <div>
            <dt>Phone</dt>
            <dd>
              <a href={callTo(phone)}>{phone}</a>
            </dd>
          </div>
        )}
        {email && (
          <div>
            <dt>Email</dt>
            <dd>
              <a href={`mailto:${email}`}>{email}</a>
            </dd>
          </div>
        )}
      </dl>
    );
  }
  // Time left is the band's "Lease ends" figure, so it is not repeated here.
  return (
    <>
      <dl className={styles.detailsList}>
        <div>
          <dt>Tenant</dt>
          <dd>
            {current.tenant ? (
              <TenantName tenant={current.tenant} links={leasing} />
            ) : (
              'Tenant not assigned'
            )}
          </dd>
        </div>
        {leasing && (
          <div>
            <dt>Term</dt>
            <dd>
              {current.monthly
                ? `Month to month since ${formatDate(current.monthly)}`
                : leaseTerm(current.startDate, current.endDate)}
            </dd>
          </div>
        )}
        {may(who, 'LEASING', 'MONEY') && (
          <>
            <div>
              <dt>Rent</dt>
              <dd>{formatMoney(current.monthlyRent)} / month</dd>
            </div>
            <div>
              <dt>Deposit</dt>
              <dd>{formatMoney(current.deposit)}</dd>
            </div>
          </>
        )}
      </dl>
      {leasing && (
        <div className={styles.detailsLinks}>
          <Link
            className={styles.stepLink}
            href={`/leases/${current.id}?propertyId=${unit.property.id}&unitId=${unit.id}`}
            aria-label="View lease"
          >
            View lease
            <Arrow />
          </Link>
        </div>
      )}
    </>
  );
}

export function unitNextSteps(
  who: Member & { zone?: string },
  unit: UnitDetail,
  today: Date,
  signals?: OverviewSignals,
): NextStep[] {
  const base = `/properties/${unit.property.id}`;
  const lease = unit.currentLease;
  const steps: NextStep[] = [];
  if (unit.openRepairs && may(who, 'REPAIRS')) {
    const first = signals?.repairs.first;
    const urgent = signals?.repairs.urgent ?? 0;
    steps.push({
      eyebrow: 'Repairs',
      heading: plural(unit.openRepairs, 'open repair'),
      detail: first ? (urgent ? `${urgent} urgent · ${first.title}` : first.title) : undefined,
      linkLabel: 'Open repairs',
      href: `${base}/maintenance?unit=${unit.id}`,
    });
  }
  if (!may(who, 'LEASING') || isArchived(unit)) return steps;
  if (!lease) {
    steps.push({
      eyebrow: 'Lease',
      heading: 'Create a lease for this unit',
      linkLabel: 'Create lease',
      href: `/leases/new?unit=${unit.id}`,
    });
  } else if (
    !lease.monthly &&
    renewalDue({ leaseEnd: lease.endDate, followed: lease.followed }, today)
  ) {
    // Time left is the band's "Lease ends" figure; the step only names the date.
    steps.push({
      eyebrow: 'Renewal',
      heading: `Lease ends ${formatDate(lease.endDate)}`,
      linkLabel: 'Review lease',
      href: `/leases/${lease.id}?propertyId=${unit.property.id}&unitId=${unit.id}`,
    });
  }
  const rentGap =
    unit.marketRent != null && unit.listedRent != null ? unit.marketRent - unit.listedRent : null;
  if (rentGap != null && rentGap > 0) {
    steps.push({
      eyebrow: 'Pricing',
      heading: `${formatMoney(rentGap)} below market rent`,
      detail: `Asking ${formatMoney(unit.listedRent)} · market ${formatMoney(unit.marketRent)}`,
      linkLabel: 'Review pricing',
      href: `${base}/listing?unit=${unit.id}`,
    });
  } else if (!lease && signals?.applicants[unit.id]) {
    const apps = signals.applicants[unit.id];
    steps.push({
      eyebrow: 'Vacancy',
      heading: plural(apps.count, 'applicant'),
      detail: `${apps.first.name} applied ${shortDate(dateIn(who.zone, apps.first.appliedAt))} · ${applicantStatus[apps.first.status] ?? 'open'}`,
      linkLabel: 'Review applicants',
      href: `${base}/applications?unit=${unit.id}`,
    });
  }
  return steps;
}

export function UnitOverview({
  who,
  unit,
  timeline,
  payments,
  signals,
  notes,
}: {
  who: Member & { zone?: string };
  unit: UnitDetail;
  timeline?: Timeline;
  payments?: PaymentsMonth;
  signals?: OverviewSignals;
  /** What the team wrote down about it. */
  notes?: ReactNode;
}) {
  const today = timeline?.today ?? new Date();
  const currentLease = unit.currentLease;
  const base = `/properties/${unit.property.id}`;
  const steps = unitNextSteps(who, unit, today, signals);
  const [money, leasing] = [may(who, 'MONEY'), may(who, 'LEASING')];
  const rents = money || leasing;
  // Rent and deposit live in the Lease terms card; the band carries time left and repairs.
  const stats: SummaryStat[] = [];
  if (currentLease && leasing)
    stats.push({
      ...(currentLease.monthly
        ? {
            label: 'Lease',
            value: 'Month to month',
            detail: `Since ${formatDate(currentLease.monthly)}`,
          }
        : {
            label: 'Lease ends',
            value: timeLeft(currentLease.endDate, today),
            detail: formatDate(currentLease.endDate),
          }),
      href: `${base}/leases?unit=${unit.id}`,
    });
  if (!currentLease && rents)
    stats.push({
      label: 'Asking rent',
      value: formatMoney(unit.listedRent),
      detail: unit.marketRent != null ? `Market ${formatMoney(unit.marketRent)}` : undefined,
    });
  if (may(who, 'REPAIRS'))
    stats.push({
      label: 'Open repairs',
      value: unit.openRepairs,
      href: `${base}/maintenance?unit=${unit.id}`,
    });

  return (
    <div className={styles.page}>
      <div className={styles.band}>
        {money ? (
          <PaymentsSummary
            payments={payments}
            today={today}
            href={`${base}/payments?unit=${unit.id}`}
            reminderHref={`/notifications?propertyId=${unit.property.id}&unitId=${unit.id}`}
            stats={stats}
          />
        ) : (
          <Figures stats={stats} />
        )}
      </div>
      {steps.length > 0 && <NextSteps steps={steps} className={styles.stepsArea} />}
      <div className={`${styles.detailsArea} ${steps.length ? '' : styles.detailsWide}`}>
        <Card className={styles.detailsPanel} id="lease-terms">
          <CardHeader title={rents ? 'Lease terms' : 'Tenant'} />
          <UnitLeaseSummary unit={unit} who={who} />
        </Card>
      </div>
      <div className={styles.unitsArea}>
        <Facts who={who} unitId={unit.id} facts={unit.facts} />
        {notes}
      </div>
      {timeline && (
        <div className={styles.archiveArea}>
          <Card>
            <details className={styles.disclosure}>
              <summary>Lease timeline</summary>
              <LeaseTimeline timeline={timeline} propertyId={unit.property.id} />
            </details>
          </Card>
        </div>
      )}
      {runsAll(who) && (
        <div className={styles.archiveArea}>
          <PlaceActions
            place={{ unitId: unit.id }}
            noun="unit"
            name={unitName(unit)}
            archived={unit.status === 'ARCHIVED'}
            restorable={!unit.property.archived}
            after={`${base}?notice=unit-deleted`}
          />
        </div>
      )}
    </div>
  );
}
