import { axisUsd, ColumnChart } from '@/components/charts/ColumnChart';
import { formatUsd } from '@/lib/ledger';
import type { CollectionMonth } from '@/lib/returns/collected';
import { bucketLabel } from '@/lib/returns/period';
import styles from './CollectionChart.module.css';

/**
 * Money received per month, deposits and late payments included, against the rent due in it. A last
 * month that is still running is drawn lighter (to date).
 */
export function CollectionChart({
  months,
  running = true,
}: {
  months: CollectionMonth[];
  running?: boolean;
}) {
  const withYear = months.length > 12;
  const isRunning = (index: number) => running && index === months.length - 1;
  return (
    <div className={styles.chart} data-testid="collection-chart">
      {months.length ? (
        <ColumnChart
          label={`Payments received against rent due, ${months.length} ${months.length === 1 ? 'month' : 'months'}`}
          series={[{ key: 'collected', label: 'Received', color: 'var(--chart-1)' }]}
          targetLabel="Rent due"
          data={months.map((month, index) => ({
            key: month.key,
            label: bucketLabel(month.key, false),
            year: withYear ? month.key.slice(0, 4) : undefined,
            title: bucketLabel(month.key, true),
            values: { collected: month.collectedCents },
            target: month.dueCents,
            partial: isRunning(index),
          }))}
          format={formatUsd}
          axisFormat={axisUsd}
        />
      ) : (
        <p className={styles.empty}>No collection data for this range.</p>
      )}
      <details className={styles.amounts}>
        <summary>View monthly amounts</summary>
        <div
          className="table-scroll"
          tabIndex={0}
          role="region"
          aria-label="Monthly rent collection amounts"
        >
          <table className="table">
            <caption className={styles.caption}>Payments received against rent due</caption>
            <thead>
              <tr>
                <th scope="col">Month</th>
                <th scope="col" className="num">
                  Received
                </th>
                <th scope="col" className="num">
                  Rent due
                </th>
              </tr>
            </thead>
            <tbody>
              {months.map((month, index) => (
                <tr key={month.key}>
                  <th scope="row">
                    {bucketLabel(month.key, true)}
                    {isRunning(index) ? ' · to date' : ''}
                  </th>
                  <td className="num">{formatUsd(month.collectedCents)}</td>
                  <td className="num">{formatUsd(month.dueCents)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
