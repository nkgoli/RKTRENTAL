import Link from 'next/link';
import { PageHeader } from '@/components/shell/PageHeader';
import { EmptyState } from '@/components/RouteStates';
import { KpiCard } from '@/components/returns/KpiCard';
import { Button } from '@/components/ui/Button';
import { Card, CardHeader } from '@/components/ui/Card';
import { Dots } from '@/components/ui/Dots';
import { Alert } from '@/components/ui/Feedback';
import { requireArea } from '@/lib/auth/access';
import { enterDueMoney } from '@/lib/money/due';
import { listMortgages } from '@/lib/mortgages/service';
import { formatDollars } from '@/lib/properties/format';
import { entryProperties } from '@/lib/properties/places';
import { AutoSubmitSelect } from '@/components/ui/AutoSubmitSelect';
import { cardSeries } from '@/components/returns/card-series';
import { CollectionChart } from '@/components/returns/CollectionChart';
import { Entries } from '@/components/returns/Entries';
import { loadEntries } from '@/components/returns/entry-list';
import { loadPropertyWorkspaceReturns } from '@/lib/metrics';
import { IncomeExpenseChart } from '@/components/returns/IncomeExpenseChart';
import { mortgageViews } from '@/lib/mortgages/view';
import { Mortgages } from '@/components/returns/Mortgages';
import { Values } from '@/components/returns/Values';
import styles from '@/components/returns/returns.module.css';
import { loadCollectionSeries } from '@/lib/returns/collected';
import {
  formatPercent,
  formatRate,
  loadReturnsOverview,
  periodParams,
  rateNote,
  resolveReturnsPeriod,
} from '@/lib/returns';
import { lastDayOf } from '@/lib/worth/core';
import { RangePicker, YearOverYear } from '@/components/returns/RangePicker';

export const dynamic = 'force-dynamic';

/** As many months as there is room for beside each other. */
const COLLECTED_MONTHS = 60;

/** Returns are summaries: whole dollars, like the rest of the reports. */
const formatUsd = (cents: number) => formatDollars(Math.round(cents) / 100);
const unitsLine = ({ units, occupied }: { units: number; occupied: number }) =>
  `${units} ${units === 1 ? 'unit' : 'units'} · ${occupied} occupied`;
/** What the ROI adds, by whether that had to be assumed. */
const APPRECIATION = {
  none: 'the yearly gain in value',
  some: 'the yearly gain in value, or 3% where it isn’t known',
  all: '3% yearly appreciation',
};

type SearchParams = Promise<{
  period?: string;
  from?: string;
  to?: string;
  property?: string;
  /** What to list: the expenses, or the other income. */
  list?: string;
  category?: string;
  q?: string;
  page?: string;
  /** Opens the form for a new entry of the list, a new value or a new mortgage. */
  add?: string;
  value?: string;
  mortgage?: string;
}>;

export default async function ReturnsPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireArea('MONEY');
  const params = await searchParams;
  const now = new Date();
  await enterDueMoney({ organizationId: session.organizationId, now });
  const period = await resolveReturnsPeriod(session.organizationId, params, now);
  const range = periodParams(period);
  const [overview, everyMortgage] = await Promise.all([
    loadReturnsOverview(session.organizationId, period),
    listMortgages(session.organizationId),
  ]);
  const selected = overview.properties.find((p) => p.propertyId === params.property) ?? null;
  const propertyId = selected?.propertyId;
  const running = period.end > now;
  const [scoped, entries, properties, collected] = await Promise.all([
    propertyId ? loadPropertyWorkspaceReturns(session.organizationId, propertyId, period) : null,
    loadEntries(session.organizationId, period, params, { propertyId, now }),
    entryProperties(session.organizationId),
    loadCollectionSeries(
      session.organizationId,
      running ? now : new Date(period.end.getTime() - 1),
      Math.min(period.months, COLLECTED_MONTHS),
      undefined,
      propertyId,
    ),
  ]);
  const activity = scoped?.report ?? overview;
  const { monthly, yearly } = activity;
  const shownProperties = selected ? [selected] : overview.properties;
  const choices = overview.properties.map((p) => ({ id: p.propertyId, name: p.propertyName }));
  const homes = selected ? choices.filter(({ id }) => id === propertyId) : choices;
  const mortgages = mortgageViews(everyMortgage, homes, now);
  const scope = selected ?? overview.portfolio;
  // A property's returns open in the combined Returns & ROI workspace, beside its projection.
  const returnsHref = (propertyId: string) =>
    `/roi-analysis?${new URLSearchParams({ property: propertyId, view: 'actual', ...range })}`;
  const scopeParams: Record<string, string> = propertyId ? { property: propertyId } : {};
  const kept = { ...range, ...scopeParams };
  const exportHref = `/returns/export?${new URLSearchParams(kept)}`;
  const mortgageHref = `/returns?${new URLSearchParams({ ...kept, mortgage: 'new' })}#mortgages`;
  const valueHref = `/returns?${new URLSearchParams({ ...kept, value: 'new' })}#values`;
  const metrics = scope?.metrics;
  const appreciation = APPRECIATION[metrics?.assumed ?? 'none'];
  const occupancy =
    (scope?.units ?? 0) > 0 ? Math.round(((scope?.occupied ?? 0) / (scope?.units ?? 1)) * 100) : 0;
  const maxNoi = Math.max(1, ...shownProperties.map((p) => Math.abs(p.metrics.noiCents)));
  // Largest NOI first, so the bars read as a ranking; properties at $0 fold into one line.
  const noiRanking = shownProperties
    .filter((p) => p.metrics.noiCents !== 0)
    .sort((a, b) => b.metrics.noiCents - a.metrics.noiCents);
  const zeroNoi = shownProperties.length - noiRanking.length;
  const cards = selected ? null : cardSeries(monthly, period, now);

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
          // What is listed and looked for goes along to another range or property.
          extra={{ ...scopeParams, ...entries.asked }}
          now={now}
        />
        <form method="get" className="row">
          {Object.entries({ ...range, ...entries.asked }).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <span className="field">
            <AutoSubmitSelect
              name="property"
              aria-label="Property"
              defaultValue={selected?.propertyId ?? 'all'}
            >
              <option value="all">All properties ({overview.properties.length})</option>
              {overview.properties.map((p) => (
                <option key={p.propertyId} value={p.propertyId}>
                  {p.propertyName}
                </option>
              ))}
            </AutoSubmitSelect>
          </span>
          <noscript>
            <Button type="submit" variant="secondary" size="sm">
              Show
            </Button>
          </noscript>
        </form>
      </section>

      {overview.properties.length === 0 && (
        <EmptyState title="No properties to report" action="View properties" href="/properties" />
      )}
      {metrics && (
        <section className="kpis three">
          <KpiCard
            label="Net operating income"
            value={formatUsd(metrics.noiCents)}
            trend={cards?.noi.trend?.label}
            trendWarm={cards?.noi.trend?.warm}
            spark={cards?.noi.spark}
            sparkTone="ok"
            sparkLabel="Monthly NOI"
          />
          <KpiCard
            label="Cash flow"
            value={formatUsd(metrics.cashFlowCents)}
            note={
              metrics.debtServiceCents || metrics.improvementsCents ? (
                `After ${[
                  metrics.debtServiceCents &&
                    `${formatUsd(metrics.debtServiceCents)} in loan payments`,
                  metrics.improvementsCents &&
                    `${formatUsd(metrics.improvementsCents)} in improvements`,
                ]
                  .filter(Boolean)
                  .join(' and ')}`
              ) : mortgages.length ? (
                'No loan payments due'
              ) : (
                <Dots
                  items={[
                    'Before loan payments',
                    <a key="add" href={mortgageHref}>
                      Add mortgage
                    </a>,
                  ]}
                />
              )
            }
          />
          <KpiCard
            label="Cap rate"
            value={formatRate(metrics.capRate, metrics)}
            note={
              metrics.valueCents === null ? (
                <a href={valueHref}>Add property value</a>
              ) : (
                rateNote(metrics)
              )
            }
          />
          <KpiCard
            label="Cash-on-cash return"
            value={formatRate(metrics.cashOnCash, metrics)}
            note={
              metrics.cashInvestedCents
                ? `On ${formatUsd(metrics.cashInvestedCents)} invested${metrics.cashOnCash === null || metrics.rateMonths === 12 ? '' : ' · per year'}`
                : shownProperties.some(({ worth }) => worth.purchase.purchasePriceCents)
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
            trend={cards?.expenseRatio.trend?.label}
            trendWarm={cards?.expenseRatio.trend?.warm}
            spark={cards?.expenseRatio.spark}
            sparkTone="warm"
            sparkLabel="Monthly expense ratio"
          />
        </section>
      )}

      {/* One selected property: the chart takes the row; a one-bar NOI ranking adds nothing. */}
      <section className={selected ? undefined : styles.charts}>
        <Card className={styles.chartCard}>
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

      {overview.properties.length > 0 && (
        <Card>
          <CardHeader title="Rent collected" />
          <CollectionChart months={collected} running={running} />
        </Card>
      )}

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
                <th scope="col" className="num" title={`Includes ${appreciation}`}>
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
                          <Dots items={unitsLine(property)} />
                        </small>
                      </span>
                    </Link>
                  </td>
                  <td className="num">{formatUsd(property.metrics.incomeCents)}</td>
                  <td className="num">{formatUsd(property.metrics.expensesCents)}</td>
                  <td className="num">
                    <strong>{formatUsd(property.metrics.noiCents)}</strong>
                  </td>
                  <td className="num">{formatRate(property.metrics.capRate, property.metrics)}</td>
                  <td className="num">
                    {formatRate(property.metrics.cashOnCash, property.metrics)}
                  </td>
                  <td className="num">{formatRate(property.metrics.roi, property.metrics)}</td>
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
                          <Dots items={unitsLine(overview.portfolio)} />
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
                    <strong>
                      {formatRate(overview.portfolio.metrics.capRate, overview.portfolio.metrics)}
                    </strong>
                  </td>
                  <td className="num">
                    <strong>
                      {formatRate(
                        overview.portfolio.metrics.cashOnCash,
                        overview.portfolio.metrics,
                      )}
                    </strong>
                  </td>
                  <td className="num">
                    <strong>
                      {formatRate(overview.portfolio.metrics.roi, overview.portfolio.metrics)}
                    </strong>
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
          Rates are per year. ROI adds {appreciation}, and yield uses scheduled rent.
          {shownProperties.some(({ metrics: { estimated } }) => estimated === 'all') &&
            ' ≈ Estimated, with less than a year of records.'}
        </p>
      </section>

      {choices.length > 0 && (
        <Entries
          list={entries}
          byCategory={{ cost: activity.expenseBreakdown, income: activity.otherIncome }}
          properties={properties}
          propertyId={selected?.propertyId}
          path="/returns"
          params={kept}
          adding={params.add !== undefined}
        />
      )}

      {shownProperties.length > 0 && (
        <Values
          key={`${propertyId} ${params.value}`}
          properties={shownProperties.map(({ propertyId, propertyName, worth }) => ({
            id: propertyId,
            name: propertyName,
            worth,
          }))}
          total={overview.portfolio?.worth.standing}
          loans={mortgages}
          until={lastDayOf(period, now)}
          adding={params.value === 'new'}
        />
      )}

      {homes.length > 0 && (
        <Mortgages
          key={params.mortgage}
          mortgages={mortgages}
          properties={homes}
          adding={params.mortgage === 'new'}
        />
      )}
    </>
  );
}
