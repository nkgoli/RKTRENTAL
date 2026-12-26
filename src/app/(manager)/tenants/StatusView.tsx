import Link from 'next/link';
import {
  Avatar,
  Badge,
  Card,
  SearchField,
  AutoSubmitSelect,
  cx,
  Dots,
  pageFrom,
  paginate,
  Pagination,
} from '@/components/ui';
import { initials } from '@/lib/tenants/format';
import type { organizationTenants } from '@/lib/tenants/queries';
import styles from './tenants.module.css';
import { unitName } from '@/lib/properties/format';

type SetupRow = Awaited<ReturnType<ReturnType<typeof organizationTenants>['setupRows']>>[number];
function href(
  q?: string,
  property?: string,
  period?: string,
  page?: number,
  needsPaymentMethod = false,
) {
  const params = new URLSearchParams({ view: 'status' });
  if (q) params.set('q', q);
  if (property) params.set('property', property);
  if (period === 'upcoming') params.set('period', period);
  if (page && page > 1) params.set('page', String(page));
  if (needsPaymentMethod) params.set('needsPaymentMethod', '1');
  return `/tenants?${params}`;
}
export function needsPaymentSetup(row: SetupRow) {
  const { checklist } = row;
  return Boolean(
    checklist && checklist.bankAdded !== 'complete' && checklist.cardOnFile !== 'complete',
  );
}
export function StatusView({
  rows,
  properties,
  q,
  property,
  period,
  page,
  needsPaymentMethod = false,
}: {
  rows: SetupRow[];
  properties: { id: string; name: string }[];
  q?: string;
  property?: string;
  period: 'current' | 'upcoming';
  page?: string;
  needsPaymentMethod?: boolean;
}) {
  const matching = rows.filter((row) => {
    if (period === 'upcoming' ? row.leaseStatus !== 'DRAFT' : row.leaseStatus !== 'ACTIVE')
      return false;
    if (property && row.property.id !== property) return false;
    return (
      !q ||
      `${row.tenant.name} ${row.tenant.email ?? ''} ${row.property.name} ${row.unit.number}`
        .toLowerCase()
        .includes(q.toLowerCase())
    );
  });
  const attention = matching.filter(needsPaymentSetup).length;
  const online = rows.some(({ checklist }) => checklist);
  const shown = needsPaymentMethod ? matching.filter(needsPaymentSetup) : matching;
  const current = pageFrom(page, shown.length, 10);
  const paged = paginate(shown, current, 10);
  return (
    <section className={styles.status} aria-labelledby="tenant-status-title">
      <Card>
        <div className="card-header">
          <h2 id="tenant-status-title">Payment setup</h2>
          {(q || property || needsPaymentMethod) && (
            <Link className="btn btn-ghost btn-sm" href={href(undefined, undefined, period)}>
              Clear filters
            </Link>
          )}
        </div>
        <form
          action="/tenants"
          method="get"
          role="search"
          aria-label="Status filters"
          className={styles.filters}
        >
          <input type="hidden" name="view" value="status" />
          <input type="hidden" name="period" value={period} />
          {needsPaymentMethod && <input type="hidden" name="needsPaymentMethod" value="1" />}
          <label className="field">
            <span>Search tenants</span>
            <SearchField name="q" defaultValue={q} placeholder="Property, tenant or email" />
          </label>
          <label className="field">
            <span>Property</span>
            <AutoSubmitSelect name="property" defaultValue={property ?? ''}>
              <option value="">All properties</option>
              {properties.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </AutoSubmitSelect>
          </label>
        </form>
        <div className={cx('chips', styles.chips)} role="group" aria-label="Lease period">
          {(['current', 'upcoming'] as const).map((value) => (
            <Link
              key={value}
              className="chip"
              aria-current={period === value ? 'true' : undefined}
              href={href(q, property, value)}
            >
              {value === 'current' ? 'Current tenants' : 'Upcoming tenants'}
            </Link>
          ))}
          {(online || needsPaymentMethod) && (
            <Link
              className="chip"
              href={href(q, property, period, 1, !needsPaymentMethod)}
              aria-current={needsPaymentMethod ? 'true' : undefined}
            >
              Needs payment method · {attention}
            </Link>
          )}
        </div>
      </Card>
      <Card flush>
        <div role="region" aria-label="Tenant payment setup">
          {paged.length === 0 ? (
            <div className={styles.empty}>
              <h3>No tenants match this view</h3>
              <Link href={href()}>View current tenants</Link>
            </div>
          ) : (
            paged.map((row) => (
              <article className={styles.setup} key={`${row.leaseId}:${row.tenant.id}`}>
                <Link
                  className={styles.person}
                  href={`/tenants/${row.tenant.id}?${new URLSearchParams({ returnTo: href(q, property, period, current, needsPaymentMethod) })}`}
                >
                  <Avatar initials={initials(row.tenant.name)} size="sm" />
                  <span>
                    <strong>{row.tenant.name}</strong>
                    <small>
                      <Dots
                        items={[
                          row.property.name,
                          row.unit.isImplicit ? 'Single-unit' : unitName(row.unit.number),
                        ]}
                      />
                    </small>
                  </span>
                </Link>
                {needsPaymentSetup(row) ? (
                  <Badge tone="warning">No payment method</Badge>
                ) : (
                  <span className={styles.setupSummary}>
                    {[
                      row.autopay && 'Autopay',
                      row.checklist?.bankAdded === 'complete' && 'Bank added',
                      row.checklist?.cardOnFile === 'complete' && 'Card on file',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                )}
              </article>
            ))
          )}
          <Pagination
            page={current}
            total={shown.length}
            size={10}
            noun="tenants"
            href={(n) => href(q, property, period, n, needsPaymentMethod)}
          />
        </div>
      </Card>
    </section>
  );
}
