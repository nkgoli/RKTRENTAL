import Link from 'next/link';
import { PageHeader } from '@/components/shell/PageHeader';
import { EmptyState } from '@/components/RouteStates';
import { KpiCard } from '@/components/dashboard/KpiCard';
import { trendOf } from '@/components/dashboard/trend';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { Alert } from '@/components/ui/Feedback';
import { Field, FormRow, Input, Select } from '@/components/ui/Forms';
import { requireManagerRole } from '@/lib/auth/access';
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from '@/lib/expenses';
import { listMortgages } from '@/lib/mortgages/service';
import { formatMoney } from '@/lib/properties/format';
import { AutoSubmitSelect } from '@/components/ui/AutoSubmitSelect';
import { propertyReportActivity } from '@/components/returns/report-activity';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics';
import { IncomeExpenseChart } from '@/components/returns/IncomeExpenseChart';
import { mortgageViews } from '@/components/returns/mortgage-view';
import { Mortgages } from '@/components/returns/Mortgages';
import styles from '@/components/returns/returns.module.css';
import {
  formatPercent,
  loadReturnsOverview,
  periodParams,
  resolveReturnsPeriod,
} from '@/lib/returns';
import { RangePicker, YearOverYear } from '@/components/returns/RangePicker';

export const dynamic = 'force-dynamic';

/** Returns are summaries: whole dollars, like the rest of the reports. */
const formatUsd = (cents: number) => formatMoney(Math.round(cents) / 100);

type SearchParams = Promise<{
  period?: string;
  from?: string;
  to?: string;
  property?: string;
  notice?: string;
  add?: string;
  mortgage?: string;
}>;

const notices: Record<string, { tone: 'success' | 'warning'; text: string }> = {
  'expense-added': { tone: 'success', text: 'Expense added.' },
  'expense-invalid': {
    tone: 'warning',
    text: 'Check the expense details: choose a property and category, enter an amount above zero and a valid date.',
  },
};

export default async function ReturnsPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireManagerRole();
  const params = await searchParams;
  const now = new Date();
  const period = await resolveReturnsPeriod(session.organizationId, params, now);
  const range = periodParams(period);
  const [overview, everyMortgage] = await Promise.all([
    loadReturnsOverview(session.organizationId, period),
    listMortgages(session.organizationId),
  ]);
  const selected = overview.properties.find((p) => p.propertyId === params.property) ?? null;
  const scoped = selected
    ? await loadPropertyWorkspaceReturns(session.organizationId, selected.propertyId, period)
    : null;
  const activity = scoped ? propertyReportActivity(scoped) : overview;
  const { monthly, yearly, expenseBreakdown } = activity;
  const shownProperties = selected ? [selected] : overview.properties;
  const homes = shownProperties.map((p) => ({ id: p.propertyId, name: p.propertyName }));
  const mortgages = mortgageViews(everyMortgage, homes, now);
  const scope = selected ?? overview.portfolio;
  // A property's returns open in the combined Returns & ROI workspace, beside its projection.
  const returnsHref = (propertyId: string) =>
    `/roi-analysis?${new URLSearchParams({ property: propertyId, view: 'actual', ...range })}`;
  const notice = params.notice ? notices[params.notice] : undefined;
  const adding = params.add !== undefined || params.notice === 'expense-invalid';
  const query = (extra: Record<string, string> = {}) =>
    new URLSearchParams({
      ...range,
      ...(selected ? { property: selected.propertyId } : {}),
      ...extra,
    }).toString();
  const exportHref = `/returns/export?${query()}`;
  // Opening, cancelling and submitting Add expense reload the report as a document, like the
  // range chips: a same-route client transition here can stall in production builds and leave
  // the form open (docs/verification/expense-cancel.md).
  const addHref = `/returns?${query({ add: '1' })}#add-expense`;
  const mortgageHref = `/returns?${query({ mortgage: 'new' })}#mortgages`;
  const metrics = scope?.metrics;
  const occupancy =
    (scope?.units ?? 0) > 0 ? Math.round(((scope?.occupied ?? 0) / (scope?.units ?? 1)) * 100) : 0;
  const maxNoi = Math.max(1, ...shownProperties.map((p) => Math.abs(p.metrics.noiCents)));
  // Largest NOI first, so the bars read as a ranking; properties at $0 fold into one line.
  const noiRanking = shownProperties
    .filter((p) => p.metrics.noiCents !== 0)
    .sort((a, b) => b.metrics.noiCents - a.metrics.noiCents);
  const zeroNoi = shownProperties.length - noiRanking.length;
  const noiSeries = monthly.map((m) => m.incomeCents - m.expensesCents);
  const expenseSeries = monthly.map((m) => m.expensesCents);
  const noiTrend = selected ? null : trendOf(noiSeries);
  const expenseTrend = selected ? null : trendOf(expenseSeries, false);
  const totalExpenses = expenseBreakdown.reduce((s, e) => s + e.amountCents, 0);

  return (
    <>
      <PageHeader
        title="Portfolio returns"
        actions={[
          { label: 'Owner payouts', href: '/payments' },
          {
            label: selected ? 'Compare with projections' : 'Property analysis',
            href: selected ? returnsHref(selected.propertyId) : '/roi-analysis',
          },
          { label: 'Export report', href: exportHref, primary: true },
        ]}
      />
      {params.property && params.property !== 'all' && !selected && (
        <Alert tone="warning">
          <p>The selected property is unavailable. Showing the portfolio report.</p>
        </Alert>
      )}
      {notice && (
        <Alert tone={notice.tone}>
          <div>{notice.text}</div>
        </Alert>
      )}

      {params.period === 'CUSTOM' &&
        (period.key !== 'CUSTOM' || params.from !== range.from || params.to !== range.to) && (
          <Alert tone="warning">
            <p>Date range adjusted to valid months through this month.</p>
          </Alert>
        )}
      <section className={styles.toolbar} aria-label="Report filters">
        <RangePicker
          period={period}
          basePath="/returns"
          extra={selected ? { property: selected.propertyId } : {}}
          now={now}
        />
        <form method="get" className="row">
          {Object.entries(range).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <Field label="Property">
            <AutoSubmitSelect name="property" defaultValue={selected?.propertyId ?? 'all'}>
              <option value="all">All properties ({overview.properties.length})</option>
              {overview.properties.map((p) => (
                <option key={p.propertyId} value={p.propertyId}>
                  {p.propertyName}
                </option>
              ))}
            </AutoSubmitSelect>
          </Field>
          <noscript>
            <Button type="submit" variant="secondary" size="sm">
              Show
            </Button>
          </noscript>
        </form>
      </section>

      {overview.properties.length === 0 && (
        <EmptyState
          scene="returns"
          title="No properties to report"
          action="View properties"
          href="/properties"
        />
      )}
      {metrics && (
        <section className="kpis three">
          <KpiCard
            label="Net operating income"
            value={formatUsd(metrics.noiCents)}
            trend={noiTrend?.label}
            trendWarm={noiTrend?.warm}
            spark={
              selected || noiSeries.length < 6 || new Set(noiSeries).size < 2
                ? undefined
                : noiSeries
            }
            sparkTone="ok"
            sparkLabel="Monthly NOI"
          />
          <KpiCard
            label="Cash flow"
            value={formatUsd(metrics.cashFlowCents)}
            note={
              metrics.debtServiceCents ? (
                `After ${formatUsd(metrics.debtServiceCents)} in loan payments`
              ) : mortgages.length ? (
                'No loan payments due'
              ) : (
                <>
                  Before loan payments · <a href={mortgageHref}>Add mortgage</a>
                </>
              )
            }
          />
          <KpiCard
            label="Cap rate"
            value={formatPercent(metrics.capRate)}
            note={
              metrics.capRate === null
                ? 'Add property value to calculate'
                : period.months === 12
                  ? undefined
                  : 'Per year'
            }
          />
          <KpiCard
            label="Cash-on-cash return"
            value={formatPercent(metrics.cashOnCash)}
            note={
              metrics.cashInvestedCents
                ? `On ${formatUsd(metrics.cashInvestedCents)} invested${period.months === 12 ? '' : ' · per year'}`
                : metrics.purchasePriceCents
                  ? 'Add loan amount to calculate'
                  : undefined
            }
          />
          <KpiCard
            label="Occupancy"
            value={`${occupancy}%`}
            note={`${scope?.occupied ?? 0} of ${scope?.units ?? 0} units today`}
            ring={occupancy}
            ringLabel={`${occupancy}% occupied`}
          />
          <KpiCard
            label="Expense ratio"
            value={formatPercent(metrics.expenseRatio)}
            trend={expenseTrend?.label}
            trendWarm={expenseTrend?.warm}
            spark={
              selected || expenseSeries.length < 6 || new Set(expenseSeries).size < 2
                ? undefined
                : expenseSeries
            }
            sparkTone="warm"
            sparkLabel="Monthly expenses"
          />
        </section>
      )}

      {/* One selected property: the chart takes the row; a one-bar NOI ranking adds nothing. */}
      <section className={selected ? undefined : 'split'}>
        <Card>
          <CardHeader title="Income vs expenses" />
          <IncomeExpenseChart
            rows={monthly}
            label={`${selected?.propertyName ?? 'Portfolio'}: ${period.label}`}
            height={240}
          />
        </Card>
        {!selected && (
          <Card>
            <CardHeader title="NOI by property" />
            <ul className={styles.barList} aria-label="Net operating income by property">
              {noiRanking.map((property) => (
                <li key={property.propertyId}>
                  <Link href={returnsHref(property.propertyId)}>{property.propertyName}</Link>
                  <strong>{formatUsd(property.metrics.noiCents)}</strong>
                  <span
                    className={styles.bar}
                    data-negative={property.metrics.noiCents < 0 ? 'true' : undefined}
                    style={{ width: `${(Math.abs(property.metrics.noiCents) / maxNoi) * 100}%` }}
                    aria-hidden="true"
                  />
                </li>
              ))}
            </ul>
            {zeroNoi > 0 && (
              <p className={styles.barNote}>
                {zeroNoi} {zeroNoi === 1 ? 'property' : 'properties'} at {formatUsd(0)}
              </p>
            )}
          </Card>
        )}
      </section>

      {yearly.length > 1 && (
        <Card>
          <CardHeader title="Year over year" />
          <YearOverYear rows={yearly} />
        </Card>
      )}

      <section className="card flush">
        <div className="card-header">
          <h3>Returns by property</h3>
        </div>
        <div
          className={styles.tableScroll}
          role="region"
          aria-label="Returns by property"
          tabIndex={0}
        >
          <table className={`table ${styles.mobileReturns}`} aria-label="Returns by property">
            <thead>
              <tr>
                <th scope="col">Property</th>
                <th scope="col" className="num">
                  Income
                </th>
                <th scope="col" className="num">
                  Expenses
                </th>
                <th scope="col" className="num">
                  NOI
                </th>
                <th scope="col" className="num">
                  Cap rate
                </th>
                <th scope="col" className="num">
                  Cash-on-cash
                </th>
                <th scope="col" className="num" title="Estimate: includes 3% yearly appreciation">
                  ROI
                </th>
                <th scope="col" className="num" title="Scheduled rent divided by property value">
                  Yield
                </th>
              </tr>
            </thead>
            <tbody>
              {shownProperties.map((property) => (
                <tr key={property.propertyId}>
                  <td>
                    <Link
                      className="cell-main"
                      href={returnsHref(property.propertyId)}
                      style={{ color: 'inherit' }}
                    >
                      <span>
                        <strong>{property.propertyName}</strong>
                        <small>
                          {property.units} {property.units === 1 ? 'unit' : 'units'} ·{' '}
                          {property.occupied} occupied
                        </small>
                      </span>
                    </Link>
                  </td>
                  <td className="num">{formatUsd(property.metrics.incomeCents)}</td>
                  <td className="num">{formatUsd(property.metrics.expensesCents)}</td>
                  <td className="num">
                    <strong>{formatUsd(property.metrics.noiCents)}</strong>
                  </td>
                  <td className="num">{formatPercent(property.metrics.capRate)}</td>
                  <td className="num">{formatPercent(property.metrics.cashOnCash)}</td>
                  <td className="num">{formatPercent(property.metrics.roi)}</td>
                  <td className="num">{formatPercent(property.metrics.yieldRate)}</td>
                </tr>
              ))}
              {!selected && overview.portfolio && (
                <tr style={{ background: 'var(--rr-subtle)' }}>
                  <td>
                    <div className="cell-main">
                      <span>
                        <strong>Portfolio</strong>
                        <small>
                          {overview.portfolio.units}{' '}
                          {overview.portfolio.units === 1 ? 'unit' : 'units'} ·{' '}
                          {overview.portfolio.occupied} occupied
                        </small>
                      </span>
                    </div>
                  </td>
                  <td className="num">
                    <strong>{formatUsd(overview.portfolio.metrics.incomeCents)}</strong>
                  </td>
                  <td className="num">
                    <strong>{formatUsd(overview.portfolio.metrics.expensesCents)}</strong>
                  </td>
                  <td className="num">
                    <strong>{formatUsd(overview.portfolio.metrics.noiCents)}</strong>
                  </td>
                  <td className="num">
                    <strong>{formatPercent(overview.portfolio.metrics.capRate)}</strong>
                  </td>
                  <td className="num">
                    <strong>{formatPercent(overview.portfolio.metrics.cashOnCash)}</strong>
                  </td>
                  <td className="num">
                    <strong>{formatPercent(overview.portfolio.metrics.roi)}</strong>
                  </td>
                  <td className="num">
                    <strong>{formatPercent(overview.portfolio.metrics.yieldRate)}</strong>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <p className={styles.footnote}>
          Rates are per year. ROI adds 3% yearly appreciation, and yield uses scheduled rent.
        </p>
      </section>

      <Card>
        <div className={`card-header ${styles.expenseHead}`}>
          <div className={styles.headTitle}>
            <h3>Expense breakdown</h3>
            <span className="muted">{formatUsd(totalExpenses)} total</span>
          </div>
          <a className="btn btn-secondary btn-sm" href={addHref}>
            + Add expense
          </a>
        </div>
        {expenseBreakdown.length === 0 ? (
          <p className="muted">No expenses this period.</p>
        ) : (
          <ul
            className={`${styles.barList} ${styles.twoColumns}`}
            aria-label="Expenses by category"
          >
            {expenseBreakdown.map((entry) => {
              const share = totalExpenses > 0 ? (entry.amountCents / totalExpenses) * 100 : 0;
              return (
                <li key={entry.category}>
                  <span>{entry.label}</span>
                  <strong>
                    {formatUsd(entry.amountCents)}{' '}
                    <span className="muted">· {share.toFixed(1)}%</span>
                  </strong>
                  {share > 0 && (
                    <span
                      className={`${styles.bar} ${styles.expenseBar}`}
                      style={{ width: `${share}%` }}
                      aria-hidden="true"
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      {homes.length > 0 && (
        <Mortgages
          key={params.mortgage}
          mortgages={mortgages}
          properties={homes}
          adding={params.mortgage === 'new'}
        />
      )}

      {adding && (
        <Card id="add-expense">
          <CardHeader
            title="Add expense"
            action={
              <a className="btn btn-ghost btn-sm" href={`/returns?${query()}`}>
                Cancel
              </a>
            }
          />
          <form method="post" action="/returns/expense" className="form">
            {Object.entries(range).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <input type="hidden" name="returnProperty" value={selected?.propertyId ?? 'all'} />
            <FormRow columns={3}>
              <Field label="Property">
                <Select name="propertyId" required defaultValue={selected?.propertyId ?? ''}>
                  <option value="" disabled>
                    Choose a property
                  </option>
                  {overview.properties.map((p) => (
                    <option key={p.propertyId} value={p.propertyId}>
                      {p.propertyName}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Category">
                <Select name="category" required>
                  {EXPENSE_CATEGORIES.map((category) => (
                    <option key={category} value={category}>
                      {EXPENSE_CATEGORY_LABELS[category]}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Amount">
                <Input name="amount" inputMode="decimal" placeholder="250.00" required />
              </Field>
            </FormRow>
            <FormRow columns={3}>
              <Field label="Date">
                <Input name="occurredOn" type="date" required />
              </Field>
              <Field label="Vendor">
                <Input name="vendor" placeholder="Optional" />
              </Field>
              <Field label="Description">
                <Input name="description" placeholder="Optional" />
              </Field>
            </FormRow>
            <div className="row">
              <Button type="submit" variant="primary">
                Save expense
              </Button>
            </div>
          </form>
        </Card>
      )}
    </>
  );
}
