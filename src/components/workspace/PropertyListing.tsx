import Link from 'next/link';
import { WayTo } from '@/components/shell/WayTo';
import { Badge, Card, CardHeader, Dots, Table } from '@/components/ui';
import type { PropertyDetail } from '@/lib/properties/data';
import type { PropertyWorkspaceReturns } from '@/lib/metrics/queries';
import { formatMoney, unitName, wholeDays } from '@/lib/properties/format';
import { propertyListingMode } from '@/components/properties/listing';
import { RentCompsPanel } from '@/components/rent-comps/RentCompsPanel';
import { EmptyState } from '@/components/RouteStates';
import styles from './PropertyListing.module.css';

export async function PropertyListing({
  property,
  returns,
  organizationId,
  zone,
  searchParams,
}: {
  property: PropertyDetail;
  returns: PropertyWorkspaceReturns;
  organizationId: string;
  /** Of whoever looks at it. */
  zone?: string;
  searchParams: Record<string, string | string[] | undefined>;
}) {
  const units = returns.unitFacts.filter((unit) => unit.status !== 'ARCHIVED');
  if (propertyListingMode(units.length) === 'single-family-comps') {
    const unit = units[0]!;
    return <section className={styles.singleFamily} aria-label="Single-family listing">
      <RentCompsPanel organizationId={organizationId} zone={zone} unitId={unit.id} searchParams={searchParams} subjectLabel={property.name} propertyLevel />
    </section>;
  }

  // Whoever can change a property adds its homes.
  const edits = `/properties/${property.id}/edit`;
  if (!units.length) return <WayTo page={edits} instead={<EmptyState title="No units to compare yet" />}>
    <EmptyState title="No units to compare yet" action="Add unit" href={`/properties/${property.id}#add-unit`} />
  </WayTo>;

  const hasConfiguration = units.some((unit) => unit.bedrooms != null || unit.bathrooms != null);
  const priced = units.filter((unit) => unit.marketRent != null).length;
  return <Card flush>
    <CardHeader title="Market rent by unit" action={<span className={styles.count}>{priced} of {units.length} with market rent</span>} />
    {!hasConfiguration && <WayTo page={edits}><p className={styles.intro}><Link href={`/properties/${property.id}#units`}>Add unit details →</Link></p></WayTo>}
    <div className={styles.tableWrap} role="region" aria-label="Market rent by unit table" tabIndex={0}>
      <Table mobile="cards" aria-label="Market rent by unit">
        <thead><tr><th scope="col">Unit</th>{hasConfiguration && <th scope="col">Configuration</th>}<th scope="col" className="num">Current / listed</th><th scope="col" className="num">Market rent</th><th scope="col" className="num">Gap / month</th><th scope="col">Status</th><th scope="col" aria-label="Compare rentals" /></tr></thead>
        <tbody>
          {units.map((unit) => {
            const comparisonRent = unit.currentRent ?? unit.listedRent;
            const gap = unit.marketRent != null && comparisonRent != null ? unit.marketRent - comparisonRent : null;
            const statusLabel = unit.status === 'OCCUPIED' ? 'Occupied' : unit.status === 'VACANT' ? 'Vacant' : 'Turnover';
            return <tr key={unit.id} className="row-link">
              <td data-cell="title"><Link className="row-anchor" href={`/properties/${property.id}/listing?unit=${unit.id}`}>{wholeDays(unitName(unit.number))}</Link></td>
              {hasConfiguration && <td data-cell="sub"><Dots items={[unit.bedrooms == null && unit.bathrooms == null ? 'Add beds / baths' : `${unit.bedrooms ?? '—'} bd · ${unit.bathrooms ?? '—'} ba`, unit.squareFeet && `${unit.squareFeet.toLocaleString('en-US')} sqft`]} /></td>}
              <td className="num" data-cell="amount">{formatMoney(comparisonRent)}<small className={styles.rentKind}>{unit.currentRent == null ? 'Listed' : 'Current lease'}</small></td>
              <td className={`num ${styles.market}`} data-cell="meta">{unit.marketRent == null ? <span className="muted">Not set</span> : formatMoney(unit.marketRent)}</td>
              <td className={`num ${styles.gap} ${gap && gap > 0 ? styles.positive : gap && gap < 0 ? styles.negative : ''}`} data-cell="sub">{gap == null || gap === 0 ? '—' : `${gap > 0 ? '+' : '−'}${formatMoney(Math.abs(gap))}`}</td>
              <td data-cell="status"><Badge tone={unit.status === 'OCCUPIED' ? 'success' : 'neutral'}>{statusLabel}</Badge></td>
              <td className="end" data-cell="hide"><Link className="btn btn-ghost btn-sm" aria-label={`See comps for unit ${unit.number}`} href={`/properties/${property.id}/listing?unit=${unit.id}`}>→</Link></td>
            </tr>;
          })}
        </tbody>
      </Table>
    </div>
  </Card>;
}
