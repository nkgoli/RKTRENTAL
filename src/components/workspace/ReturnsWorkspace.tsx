import Link from 'next/link';
import { Fragment } from 'react';
import { Card, CardHeader } from '@/components/ui';
import { SummaryBand } from '@/components/ui/SummaryBand';
import { RangePicker, YearOverYear } from '@/components/returns/RangePicker';
import { formatDollars, unitName } from '@/lib/properties/format';
import type { ScopedReturns } from '@/lib/metrics/scoped';
import { IncomeExpenseChart } from '@/components/returns/IncomeExpenseChart';
import type { ExpenseList } from '@/components/returns/expense-view';
import { Expenses } from '@/components/returns/Expenses';
import type { RepeatingView } from '@/lib/expenses/view';
import type { MortgageView } from '@/lib/mortgages/view';
import type { EntryProperty } from '@/lib/properties/places';
import { Mortgages } from '@/components/returns/Mortgages';
import { formatRate, rateNote } from '@/lib/returns/core';
import { periodParams } from '@/lib/returns/period';
import returnStyles from '@/components/returns/returns.module.css';
import styles from './ReturnsWorkspace.module.css';

const moneyCents = (amount: number) => formatDollars(amount / 100);
const wholeDollars = (cents: number) => Math.round(cents / 100) * 100;

export function ReturnsWorkspace({
  returns,
  propertyId,
  propertyName,
  mortgages,
  expenses,
  repeating,
  properties,
  asked = {},
  now,
}: {
  returns: ScopedReturns;
  propertyId: string;
  propertyName: string;
  mortgages: MortgageView[];
  /** Of a home, what is for that home alone. */
  expenses: ExpenseList;
  repeating: RepeatingView[];
  /** What an expense can be for instead. */
  properties: EntryProperty[];
  /** What the address has to keep. */
  asked?: Record<string, string>;
  now?: Date;
}) {
  const title = returns.unitNumber ? unitName(returns.unitNumber) : propertyName;
  const path = `/properties/${propertyId}/returns`;
  const { expensesCents } = returns.metrics;
  const { sharedCents } = returns;
  // The two are shown in whole dollars, and add up to all that was spent.
  const own = returns.unitId ? wholeDollars(expensesCents - sharedCents) : 0;
  const running = [
    { name: 'Own costs', cents: own },
    { name: 'Shared costs', cents: sharedCents && wholeDollars(expensesCents) - own },
  ].filter(({ cents }) => cents);
  return (
    <div className={styles.page}>
      <RangePicker
        period={returns.period}
        basePath={path}
        extra={{ ...asked, ...expenses.asked }}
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
                Costs of the whole building are shared by rent. Projections cover the whole
                property.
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
              returns.metrics.purchasePriceCents === null
                ? 'Add property value to calculate'
                : rateNote(returns.metrics),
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
            <dl className={styles.statement}>
              <dt>Rent collected</dt>
              <dd>{moneyCents(returns.metrics.incomeCents)}</dd>
              {(running.length
                ? running
                : [{ name: 'Operating expenses', cents: expensesCents }]
              ).map(({ name, cents }) => (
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
            <Mortgages
              mortgages={mortgages}
              properties={[{ id: propertyId, name: propertyName }]}
            />
          )}
        </div>
      </div>
      <Expenses
        list={expenses}
        repeating={repeating}
        byCategory={returns.expenseBreakdown}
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
