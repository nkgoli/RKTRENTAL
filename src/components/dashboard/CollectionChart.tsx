import {
  COLLECTION_RANGES,
  type CollectionMonth,
  type CollectionRange,
} from '@/lib/dashboard/queries';
import { bucketLabel } from '@/lib/returns/period';
import { formatUsd } from '@/lib/ledger';
import { axisUsd, ColumnChart } from '@/components/charts/ColumnChart';
import styles from './CollectionChart.module.css';


/** 6M / 12M / 2Y / 5Y switch, kept in the URL. */
export function CollectionRangeChips({ range }: { range: CollectionRange }) {
  return (
    <div className="chips" role="group" aria-label="Rent collection range">
      {(Object.keys(COLLECTION_RANGES) as CollectionRange[]).map((key) => (
        <a
          key={key}
          className={`chip${range === key ? ' active' : ''}`}
          href={key === '6M' ? '/dashboard' : `/dashboard?range=${key}`}
          aria-current={range === key ? 'true' : undefined}
        >
          {key}
        </a>
      ))}
    </div>
  );
}

/**
 * Money received per month, deposits and late payments included, against the rent due in it; the
 * current month is drawn lighter (to date).
 */
export function CollectionChart({ months }: { months: CollectionMonth[]; range?: CollectionRange }) {
  const withYear = months.length > 12;
  return (
    <div className={styles.chart} data-testid="collection-chart">
      {months.length ? (
        <ColumnChart
          label={`Payments received against rent due, last ${months.length} months`}
          series={[{ key: 'collected', label: 'Received', color: 'var(--chart-1)' }]}
          targetLabel="Rent due"
          data={months.map((month, index) => ({
            key: month.key,
            label: bucketLabel(month.key, false),
            year: withYear ? month.key.slice(0, 4) : undefined,
            title: bucketLabel(month.key, true),
            values: { collected: month.collectedCents },
            target: month.dueCents,
            partial: index === months.length - 1,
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
                    {index === months.length - 1 ? ' · to date' : ''}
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
