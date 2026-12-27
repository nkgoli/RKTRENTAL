import { leaseAgreements } from '@/components/lease-signing/LeaseAgreementList';
import look from '@/components/look/look.module.css';
import { EmptyState } from '@/components/RouteStates';
import { RuleFolds } from '@/components/rules/RuleFolds';
import { Icon } from '@/components/shell/Icons';
import { TENANT } from '@/components/shell/nav';
import { cx } from '@/components/ui/cx';
import { Dots } from '@/components/ui/Dots';
import { requireTenantRole } from '@/lib/auth/access';
import { personOf } from '@/lib/auth/person';
import { AT_NAME, conditionPath, progressText } from '@/lib/condition/core';
import { conditionOf } from '@/lib/condition/load';
import { db } from '@/lib/db/client';
import { loadTenantDeposit } from '@/lib/deposits/load';
import { homeName } from '@/lib/homes/plan';
import { ordinal } from '@/lib/lease-create/format';
import { hasStarted, pastEndDate } from '@/lib/leases/current';
import { dateInput } from '@/lib/leases/core';
import { statusLabel, term as termOf } from '@/lib/leases/format';
import { graceText } from '@/lib/leases/term-fields';
import { formatUsd } from '@/lib/ledger/core';
import { changeText } from '@/lib/ledger/steps';
import { callTo } from '@/lib/phone';
import { formatBytes, formatDate, wholeDays } from '@/lib/properties/format';
import { rulesOf } from '@/lib/rules/counts';
import { canPreview, loadTenantLease, type TenantLeaseView } from '@/lib/tenant-portal';
import { Fact, Facts } from '../_components/Facts';
import { Deposit, LANDLORD, Section, ToSign } from '../_components/parts';
import { Photo } from '../_components/Photo';
import styles from '../tenant.module.css';

export const dynamic = 'force-dynamic';

type Row = Awaited<ReturnType<typeof leaseAgreements>>[number];

/** What a lease that isn't running is, and nothing for the one that is. */
function standing({ over, status, term }: TenantLeaseView, now: Date): string {
  if (over || status === 'DRAFT') return statusLabel(status);
  if (!hasStarted({ startDate: term.start }, now)) return `Starts ${formatDate(term.start)}`;
  if (!term.monthly && pastEndDate({ endDate: term.end }, now)) return 'Ended';
  return '';
}

function Terms({ view, state, now }: { view: TenantLeaseView; state: Row['state']; now: Date }) {
  const { term, manager, notice, tenantName, whenSigned } = view;
  const signed = (text: string | undefined) => text && <small>{text}</small>;
  const people = [
    tenantName,
    ...view.coTenants,
    ...view.occupants.filter((name) => name !== tenantName),
  ];
  return (
    <Section
      id="overview"
      title={view.premises}
      side={
        <span className={cx(look.mute, look.num)}>
          {state?.open ? state.label : standing(view, now)}
        </span>
      }
    >
      <Facts>
        <Fact name="Rent">
          {formatUsd(view.monthlyRentCents)} a month
          <small>Due on the {ordinal(view.rentDueDay)}</small>
          {view.rentChanges.map((change) => (
            <small key={change.from.getTime()}>
              From {formatDate(change.from)}: {changeText(change)}
            </small>
          ))}
          {signed(whenSigned.rent)}
        </Fact>
        <Fact name="Term">
          {term.monthly ? (
            <>
              Month to month
              <small>
                {term.monthly <= now ? 'Since' : 'From'} {formatDate(term.monthly)}
              </small>
            </>
          ) : (
            wholeDays(`${formatDate(term.start)} – ${formatDate(term.end)}`)
          )}
          {signed(whenSigned.term)}
        </Fact>
        {(view.lateFeeCents > 0 || whenSigned.lateFee) && (
          <Fact name="Late fee">
            {view.lateFeeCents ? formatUsd(view.lateFeeCents) : 'None'}
            {view.lateFeeCents > 0 && (
              <small>After {view.graceDays ? graceText(view.graceDays) : 'the due day'}</small>
            )}
            {signed(whenSigned.lateFee)}
          </Fact>
        )}
        <Fact name="Deposit">
          {formatUsd(view.depositCents)}
          {signed(whenSigned.deposit)}
        </Fact>
        {(people.length > 1 || whenSigned.occupants) && (
          <Fact name="Occupants">
            {people.join(', ')}
            {signed(whenSigned.occupants)}
          </Fact>
        )}
        {notice?.kind === 'move-out' && (
          <>
            {notice.noticeGivenAt && (
              <Fact name="Notice given">{formatDate(notice.noticeGivenAt)}</Fact>
            )}
            <Fact name="Moving out">{formatDate(notice.moveOutDate)}</Fact>
          </>
        )}
        <Fact name="Managed by">
          {manager.name}
          {manager.phone && (
            <small>
              <a href={callTo(manager.phone)}>{manager.phone}</a>
            </small>
          )}
          {manager.email && (
            <small>
              <a href={`mailto:${manager.email}`}>{manager.email}</a>
            </small>
          )}
        </Fact>
      </Facts>
      {state && !state.open && state.action && (
        <a className={cx('btn btn-secondary', styles.wide)} href={`/sign/leases/${view.leaseId}`}>
          View signed lease
        </a>
      )}
    </Section>
  );
}

function Documents({ documents }: Pick<TenantLeaseView, 'documents'>) {
  return (
    <Section
      id="documents"
      title="Files"
      side={!documents.length && <span className={look.mute}>None yet</span>}
    >
      {documents.length > 0 && (
        <ul className={styles.rows}>
          {documents.map(
            ({ id, name, mimeType, createdAt, sizeBytes, previewUrl, downloadUrl }) => (
              <li key={id} className={styles.file}>
                <span>
                  {canPreview(mimeType) ? (
                    <a
                      href={previewUrl}
                      target="_blank"
                      rel="noreferrer"
                      aria-label={`Preview ${name} (opens in a new tab)`}
                    >
                      {name}
                    </a>
                  ) : (
                    name
                  )}
                  <small>
                    <Dots items={[formatDate(createdAt), formatBytes(sizeBytes)]} />
                  </small>
                </span>
                <a className={look.ghost} href={downloadUrl} aria-label={`Download ${name}`}>
                  <Icon name="download" size={20} />
                </a>
              </li>
            ),
          )}
        </ul>
      )}
    </Section>
  );
}

/** Their other leases, each a link to all of it. */
function Others({ rows }: { rows: Row[] }) {
  return (
    <Section title="Other leases">
      <ul className={styles.rows}>
        {rows.map(({ lease, state }) => (
          <li key={lease.id} className={look.line}>
            <span>
              <a href={`${TENANT.lease}?lease=${lease.id}`}>{homeName(lease.unit)}</a>
              <small>
                {wholeDays(termOf(lease.startDate, lease.endDate, lease.term === 'MONTHLY'))}
              </small>
            </span>
            <span className={look.mute}>{state?.label}</span>
          </li>
        ))}
      </ul>
    </Section>
  );
}

export default async function TenantLeasePage({
  searchParams,
}: {
  searchParams?: Promise<{ lease?: string }>;
}) {
  const session = await requireTenantRole();
  const [view, leases] = await Promise.all([
    loadTenantLease(session, { leaseId: (await searchParams)?.lease }),
    leaseAgreements(session),
  ]);
  const now = new Date();
  const person = personOf(session);
  const [condition, deposit, rules] =
    view && person
      ? await Promise.all([
          conditionOf(person, view.leaseId, { now }),
          loadTenantDeposit(person, view.leaseId, { now }),
          rulesOf(db, person.organizationId, view.leaseId, now),
        ])
      : [[], null, []];
  const others = leases.filter(({ lease, state }) => !state?.open && lease.id !== view?.leaseId);
  return (
    <>
      <ToSign rows={leases.filter(({ state }) => state?.open)} now={now} />
      {view ? (
        <>
          <Terms
            view={view}
            state={leases.find(({ lease }) => lease.id === view.leaseId)?.state ?? null}
            now={now}
          />
          {rules.length > 0 && (
            <section aria-labelledby="rules">
              <div className={look.sec}>
                <h2 id="rules">House rules</h2>
              </div>
              <RuleFolds rules={rules} today={dateInput(now)} />
            </section>
          )}
          {condition.length > 0 && (
            <Section title="Condition">
              {condition.map((line) => (
                <p key={line.at} className={look.line}>
                  <a className={styles.name} href={conditionPath('TENANT', line)}>
                    {AT_NAME[line.at]}
                  </a>
                  <span className={look.mute}>
                    {progressText(line.progress, 'TENANT', LANDLORD)}
                  </span>
                </p>
              ))}
            </Section>
          )}
          {deposit && <Deposit deposit={deposit} now={now} />}
          <Documents documents={view.documents} />
          {view.photos.length > 0 && (
            <Section id="photos" title="Photos">
              <ul className={styles.views}>
                {view.photos.map(({ id, url, caption, name }) => (
                  <li key={id}>
                    <Photo src={url} alt={caption ?? name} />
                  </li>
                ))}
              </ul>
            </Section>
          )}
        </>
      ) : (
        !leases.length && (
          <EmptyState title="No active lease yet" action="Check again" href={TENANT.lease} />
        )
      )}
      {others.length > 0 && <Others rows={others} />}
    </>
  );
}
