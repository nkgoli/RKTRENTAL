import Link from 'next/link';
import { Fragment } from 'react';
import { Card, CardHeader } from '@/components/ui';
import { SummaryBand } from '@/components/ui/SummaryBand';
import { RangePicker, YearOverYear } from '@/components/returns/RangePicker';
import { formatDollars, unitName } from '@/lib/properties/format';
import type { ScopedReturns } from '@/lib/metrics/scoped';
import { IncomeExpenseChart } from '@/components/returns/IncomeExpenseChart';
import { Entries } from '@/components/returns/Entries';
import type { EntryList } from '@/components/returns/entry-list';
import type { MortgageView } from '@/lib/mortgages/view';
import type { EntryProperty } from '@/lib/properties/places';
import { Mortgages } from '@/components/returns/Mortgages';
import { Values } from '@/components/returns/Values';
import { formatRate, rateNote } from '@/lib/returns/core';
import { periodParams } from '@/lib/returns/period';
import { lastDayOf } from '@/lib/worth/core';
import type { WorthView } from '@/lib/worth/view';
import returnStyles from '@/components/returns/returns.module.css';
import styles from './ReturnsWorkspace.module.css';

const moneyCents = (amount: number) => formatDollars(amount / 100);
const wholeDollars = (cents: number) => Math.round(cents / 100) * 100;

type Part = { name: string; cents: number };
/** Parts of a sum in whole dollars, which add up to it: the last one is what the others leave. */
function inDollars(parts: Part[]): Part[] {
  const last = parts.findLastIndex(({ cents }) => cents);
  let left = wholeDollars(parts.reduce((sum, { cents }) => sum + cents, 0));
  return parts.map(({ name, cents }, index) => {
    const shown = index === last ? left : wholeDollars(cents);
    left -= shown;
    return { name, cents: shown };
  });
}

export function ReturnsWorkspace({
  returns,
  propertyId,
  propertyName,
  worth,
  mortgages,
  entries,
  properties,
  asked = {},
  addingValue,
  now,
}: {
  returns: ScopedReturns;
  propertyId: string;
  propertyName: string;
  worth: WorthView;
  mortgages: MortgageView[];
  /** Of a home, what is for that home alone. */
  entries: EntryList;
  /** What an entry can be for instead. */
  properties: EntryProperty[];
  /** What the address has to keep. */
  asked?: Record<string, string>;
  /** Opens the form for what it is worth right away. */
  addingValue?: boolean;
  now?: Date;
}) {
  const title = returns.unitNumber ? unitName(returns.unitNumber) : propertyName;
  const path = `/properties/${propertyId}/returns`;
  const { incomeCents, expensesCents } = returns.metrics;
  const { sharedCents, sharedIncomeCents, collectedCents } = returns;
  const income = inDollars([
    { name: 'Rent collected', cents: collectedCents },
    { name: 'Other income', cents: incomeCents - collectedCents - sharedIncomeCents },
    { name: 'Shared income', cents: sharedIncomeCents },
  ]).filter(({ cents }, index) => !index || cents);
  const costs = returns.unitId
    ? inDollars([
        { name: 'Own costs', cents: expensesCents - sharedCents },
        { name: 'Shared costs', cents: sharedCents },
      ]).filter(({ cents }) => cents)
    : [];
  if (!costs.length) costs.push({ name: 'Operating expenses', cents: expensesCents });
  const range = periodParams(returns.period);
  return (
    <div className={styles.page}>
      <RangePicker
        period={returns.period}
        basePath={path}
        extra={{ ...asked, ...entries.asked }}
        now={now}
      />
      <SummaryBand
        label={`${title} returns`}
        eyebrow="Net operating income"
        value={moneyCents(returns.metrics.noiCents)}
        danger={returns.metrics.noiCents < 0}
        footer={
          <>
            <a
              className="btn btn-secondary btn-sm"
              href={`/roi-analysis?${new URLSearchParams({ property: propertyId, view: 'actual', ...periodParams(returns.period) })}`}
            >
              Compare with projections
            </a>
            {returns.unitId && (
              <span className={styles.footNote}>
                Costs and income of the whole building are shared by rent. Projections cover the
                whole property.
              </span>
            )}
          </>
        }
        stats={[
          { label: 'Cash flow', value: moneyCents(returns.metrics.cashFlowCents) },
          {
            label: 'Cap rate',
            value: formatRate(returns.metrics.capRate, returns.metrics),
            detail:
              returns.metrics.valueCents === null ? (
                <a href={`${path}?${new URLSearchParams({ ...range, value: 'new' })}#values`}>
                  Add property value
                </a>
              ) : (
                rateNote(returns.metrics)
              ),
          },
        ]}
      />
      <div className="split">
        <Card className={returnStyles.chartCard}>
          <CardHeader title="Income vs expenses" />
          <IncomeExpenseChart rows={returns.monthly} label={`${title}: ${returns.period.label}`} />
        </Card>
        <div className="col">
          <Card>
            <CardHeader title="Income statement" />
            <dl className={returnStyles.statement}>
              {income.map(({ name, cents }) => (
                <Fragment key={name}>
                  <dt>{name}</dt>
                  <dd>{moneyCents(cents)}</dd>
                </Fragment>
              ))}
              {costs.map(({ name, cents }) => (
                <Fragment key={name}>
                  <dt>{name}</dt>
                  <dd>−{moneyCents(cents)}</dd>
                </Fragment>
              ))}
              <dt>
                <strong>Net operating income</strong>
              </dt>
              <dd>
                <strong>{moneyCents(returns.metrics.noiCents)}</strong>
              </dd>
              <dt>Loan payments</dt>
              <dd>−{moneyCents(returns.metrics.debtServiceCents)}</dd>
              {returns.metrics.improvementsCents > 0 && (
                <>
                  <dt>Improvements</dt>
                  <dd>−{moneyCents(returns.metrics.improvementsCents)}</dd>
                </>
              )}
              <dt>
                <strong>Cash flow</strong>
              </dt>
              <dd>
                <strong>{moneyCents(returns.metrics.cashFlowCents)}</strong>
              </dd>
            </dl>
            {returns.unitId && (
              <p className={styles.rollup}>
                Rolls up into{' '}
                <Link
                  href={`/properties/${propertyId}/returns?${new URLSearchParams(periodParams(returns.period))}`}
                >
                  {propertyName} returns
                </Link>{' '}
                and{' '}
                <Link href={`/returns?${new URLSearchParams(periodParams(returns.period))}`}>
                  portfolio returns
                </Link>
                .
              </p>
            )}
          </Card>
          {!returns.unitId && (
            <>
              <Values
                properties={[{ id: propertyId, name: propertyName, worth }]}
                loans={mortgages}
                until={lastDayOf(returns.period, now ?? new Date())}
                adding={addingValue}
              />
              <Mortgages
                mortgages={mortgages}
                properties={[{ id: propertyId, name: propertyName }]}
              />
            </>
          )}
        </div>
      </div>
      <Entries
        list={entries}
        byCategory={{ cost: returns.expenseBreakdown, income: returns.otherIncome }}
        properties={properties}
        propertyId={propertyId}
        unitId={returns.unitId ?? undefined}
        path={path}
        params={{ ...periodParams(returns.period), ...asked }}
      />
      {returns.yearly.length > 1 && (
        <Card>
          <CardHeader title="Year over year" />
          <YearOverYear rows={returns.yearly} />
        </Card>
      )}
    </div>
  );
}
