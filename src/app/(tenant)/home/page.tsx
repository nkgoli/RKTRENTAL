import { EmptyState } from '@/components/RouteStates';
import { leaseAgreements } from '@/components/lease-signing/LeaseAgreementList';
import look from '@/components/look/look.module.css';
import { TENANT } from '@/components/shell/nav';
import { cx } from '@/components/ui/cx';
import { requireTenantRole } from '@/lib/auth/access';
import { personOf } from '@/lib/auth/person';
import { conditionOf } from '@/lib/condition/load';
import { db } from '@/lib/db/client';
import { loadTenantDeposit } from '@/lib/deposits/load';
import { formatDate } from '@/lib/properties/format';
import { todayIn } from '@/lib/reader-day';
import { rulePath, sinceText, type RuleNews } from '@/lib/rules/core';
import { ruleNews } from '@/lib/rules/counts';
import { formatUsd, nearDay } from '@/lib/tenant-pay';
import {
  canPreview,
  loadFormerHome,
  loadTenantHome,
  managerContact,
  repairState,
  type FormerHomeView,
  type TenantHomeView,
} from '@/lib/tenant-portal';
import {
  Company,
  Conditions,
  Deposit,
  Payments,
  Rent,
  Section,
  ToSign,
} from '../_components/parts';
import styles from '../tenant.module.css';
import { NewLease } from './NewLease';

export const dynamic = 'force-dynamic';

/** The house rules they haven't been asked to follow until now. */
function Rules({ news, today }: { news: RuleNews[]; today: string }) {
  if (!news.length) return null;
  const changed = news.filter((rule) => rule.changed).length;
  const rules = news.length > 1 ? 'rules' : 'rule';
  const title =
    changed === news.length
      ? `House ${rules} changed`
      : changed
        ? `House ${rules}`
        : `New house ${rules}`;
  return (
    <Section title={title}>
      {news.map((rule) => (
        <p key={rule.id} className={look.line}>
          <a className={styles.name} href={rulePath(rule.id)}>
            {rule.title}
          </a>
          <span className={look.mute}>{sinceText(rule.startsOn, today)}</span>
        </p>
      ))}
    </Section>
  );
}

/** Their lease in a line, and what comes after it. */
function Lease({ home, now }: { home: TenantHomeView; now: Date }) {
  const { term, monthlyFrom, next, notice } = home;
  const day = (date: Date) => nearDay(date, now);
  const until =
    notice?.kind === 'move-out'
      ? `Moving out ${day(notice.moveOutDate)}`
      : term.start > now
        ? `Starts ${day(term.start)}`
        : monthlyFrom
          ? `Month to month${monthlyFrom > now ? ` from ${day(monthlyFrom)}` : ''}`
          : `Ends ${day(term.end)}`;
  return (
    <Section
      title="Lease"
      side={
        <a className={look.text} href={TENANT.lease} aria-label="Open the lease">
          Open
        </a>
      }
    >
      <p className={look.line}>
        <span className={styles.price}>{formatUsd(home.rentCents)} a month</span>
        <span className={cx(look.mute, styles.until)}>{until}</span>
      </p>
      {next && (
        <p className={look.line}>
          <span className={styles.price}>{formatUsd(next.cents)} a month</span>
          <span className={cx(look.mute, styles.until)}>
            From {day(next.from)}
            {next.until && ` until ${day(next.until)}`}
          </span>
        </p>
      )}
      {notice?.kind === 'renewal' && (
        <a className={cx('btn btn-secondary', styles.wide)} href={`${TENANT.messages}?ask=renew`}>
          Ask to renew
        </a>
      )}
    </Section>
  );
}

function Repairs({ open, any, report }: TenantHomeView['repairs']) {
  return (
    <Section
      title="Repairs"
      side={
        any ? (
          <a className={look.text} href={TENANT.repairs} aria-label="All repairs">
            All
          </a>
        ) : (
          <span className={look.mute}>None open</span>
        )
      }
    >
      {open.map((repair) => (
        <p key={repair.id} className={look.line}>
          <a className={styles.name} href={`${TENANT.repairs}#request-${repair.id}`}>
            {repair.title}
          </a>
          <span className={look.mute}>{repairState(repair)}</span>
        </p>
      ))}
      {any && !open.length && <p className={cx(look.line, look.mute)}>None open</p>}
      {report && (
        <a className={cx('btn btn-secondary', styles.wide)} href={TENANT.report}>
          Report a repair
        </a>
      )}
    </Section>
  );
}

function Files({
  home: { files, leaseId },
  over,
  signed,
}: {
  home: FormerHomeView;
  over: boolean;
  signed: boolean;
}) {
  return (
    <Section
      title="Files"
      side={
        <a
          className={look.text}
          href={`${TENANT.lease}${over ? `?lease=${leaseId}` : ''}#documents`}
          aria-label="All files"
        >
          All
        </a>
      }
    >
      <div className={look.files}>
        {signed && (
          <a className={look.text} href={`/sign/leases/${leaseId}`}>
            Signed lease
          </a>
        )}
        <a className={look.text} href={`${TENANT.pay}#receipts`}>
          Receipts
        </a>
        {files.map(({ id, name, mimeType }) => (
          <a
            key={id}
            className={look.text}
            href={`/api/files/${id}/${canPreview(mimeType) ? 'preview' : 'download'}`}
            target="_blank"
            rel="noreferrer"
          >
            {name.replace(/\.\w{2,5}$/, '')}
          </a>
        ))}
      </div>
    </Section>
  );
}

export default async function TenantHomePage() {
  const session = await requireTenantRole();
  const { zone } = session;
  const now = new Date();
  const [current, leases] = await Promise.all([
    loadTenantHome(session, now),
    leaseAgreements(session),
  ]);
  const home = current ?? (await loadFormerHome(session, now));
  const toSign = leases.filter(({ state }) => state?.mine);
  // Whoever moved out before the others pays nothing there, and still has what they signed.
  const left = home ? undefined : leases.find((row) => row.left);
  const last =
    home && !current
      ? { id: home.leaseId, day: home.term.end }
      : left && { id: left.lease.id, day: left.lease.endDate };
  if (!home && !left && !toSign.length)
    return <EmptyState title="No active lease yet" action="Check again" href={TENANT.home} />;
  const person = personOf(session);
  const contact = current?.manager ?? (await managerContact(session.organizationId));
  const [condition, deposit, news] =
    home && person
      ? await Promise.all([
          conditionOf(person, home.leaseId, { now }),
          loadTenantDeposit(person, home.leaseId, { now }),
          current ? ruleNews(db, person.organizationId, home.leaseId, person.id, now) : [],
        ])
      : [[], null, []];
  const signed = leases.some(
    ({ lease, state }) => lease.id === home?.leaseId && !state?.open && state?.action,
  );

  return (
    <>
      {home && <Rent pay={home.pay} now={now} zone={zone} link />}
      <ToSign rows={toSign} now={now} />
      <Rules news={news} today={todayIn(zone, now)} />
      <Conditions lines={condition} />
      {deposit && <Deposit deposit={deposit} now={now} zone={zone} />}
      {current &&
        (current.offer ? (
          <NewLease
            offer={current.offer}
            manager={current.manager}
            says={{
              ends: current.monthlyFrom ? '' : `Ends ${nearDay(current.term.end, now)}`,
              from: nearDay(new Date(current.offer.from), now),
              until: formatDate(new Date(current.offer.until)),
              answered: current.offer.answered
                ? nearDay(new Date(current.offer.answered), now)
                : '',
            }}
          />
        ) : (
          <Lease home={current} now={now} />
        ))}
      {last && (
        <Section
          title="Lease"
          side={
            <a
              className={look.text}
              href={`${TENANT.lease}?lease=${last.id}`}
              aria-label="Open the lease"
            >
              Open
            </a>
          }
        >
          <p className={cx(look.line, look.mute)}>Ended {nearDay(last.day, now)}</p>
        </Section>
      )}
      {current && <Repairs {...current.repairs} />}
      {home && (
        <>
          <Section
            title="Payments"
            side={
              home.pay.receipts.length > 0 && (
                <a className={look.text} href={`${TENANT.pay}#receipts`} aria-label="All payments">
                  All
                </a>
              )
            }
          >
            <Payments receipts={home.pay.receipts.slice(0, 2)} />
          </Section>
          <Files home={home} over={!current} signed={signed} />
        </>
      )}
      {contact.isCompany && <Company contact={contact} />}
    </>
  );
}
