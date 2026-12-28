import Link from 'next/link';
import { Card, CardHeader } from '@/components/ui';
import { SummaryBand } from '@/components/ui/SummaryBand';
import { RangePicker, YearOverYear } from '@/components/returns/RangePicker';
import { formatDollars, unitName } from '@/lib/properties/format';
import type { ScopedReturns } from '@/lib/metrics/scoped';
import { IncomeExpenseChart } from '@/components/returns/IncomeExpenseChart';
import type { EntryProperty } from '@/components/returns/EntryDialog';
import type { ExpenseList } from '@/components/returns/expense-view';
import { Expenses } from '@/components/returns/Expenses';
import type { RepeatingView } from '@/lib/expenses/view';
import type { MortgageView } from '@/lib/mortgages/view';
import { Mortgages } from '@/components/returns/Mortgages';
import { formatRate, rateNote } from '@/lib/returns/core';
import { periodParams } from '@/lib/returns/period';
import returnStyles from '@/components/returns/returns.module.css';
import styles from './ReturnsWorkspace.module.css';

const moneyCents = (amount: number) => formatDollars(amount / 100);

export function ReturnsWorkspace({
  returns,
  propertyId,
  propertyName,
  mortgages,
  expenses = null,
  repeating = [],
  properties = [],
  now,
}: {
  returns: ScopedReturns;
  propertyId: string;
  propertyName: string;
  mortgages: MortgageView[];
  /** Only of a whole property. */
  expenses?: ExpenseList | null;
  repeating?: RepeatingView[];
  /** What an expense can be for instead. */
  properties?: EntryProperty[];
  now?: Date;
}) {
  const title = returns.unitNumber ? unitName(returns.unitNumber) : propertyName;
  const path = `/properties/${propertyId}/returns`;
  return (
    <div className={styles.page}>
      <RangePicker
        period={returns.period}
        basePath={path}
        extra={returns.unitId ? { unit: returns.unitId } : expenses?.asked}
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
                Unit income follows settled payments; property costs are shared by rent. Projections
                cover the whole property.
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
              <dt>Operating expenses</dt>
              <dd>−{moneyCents(returns.metrics.expensesCents)}</dd>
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
      {expenses && (
        <Expenses
          list={expenses}
          repeating={repeating}
          byCategory={returns.expenseBreakdown}
          properties={properties}
          propertyId={propertyId}
          path={path}
          params={periodParams(returns.period)}
        />
      )}
      {returns.yearly.length > 1 && (
        <Card>
          <CardHeader title="Year over year" />
          <YearOverYear rows={returns.yearly} />
        </Card>
      )}
    </div>
  );
}
