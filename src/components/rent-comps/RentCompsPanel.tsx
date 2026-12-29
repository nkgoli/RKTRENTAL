import Link from 'next/link';
import { Alert, Badge, Card } from '@/components/ui';
import { EmptyState } from '@/components/RouteStates';
import { WayTo } from '@/components/shell/WayTo';
import { parseFilters } from '@/lib/comps/core';
import {
  buildCompsHref,
  compsSurfacePath,
  legacyContext,
  resolveContextUnit,
  isCompsSurface,
  unitsForProperty,
  type CompsNavContext,
} from '@/lib/comps/navigation';
import { compsSettings, fetchComps, listPricingUnits, subjectFacts } from '@/lib/comps/service';
import { bedBath, formatDate, formatMoney, unitLabel } from '@/lib/properties/format';
import { dateIn } from '@/lib/reader-day';
import { CompsWorkbench } from '@/app/(manager)/rent-comps/CompsWorkbench';
import { FilterBar, UnitPicker } from '@/app/(manager)/rent-comps/FilterBar';
import { refreshCompsAction } from '@/app/(manager)/rent-comps/actions';
import styles from '@/app/(manager)/rent-comps/comps.module.css';

type Search = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const statusLabel = { OCCUPIED: 'Occupied', VACANT: 'Vacant', TURNOVER: 'Turnover' } as const;

export async function RentCompsPanel({
  organizationId,
  zone,
  unitId,
  searchParams = {},
  subjectLabel,
  propertyLevel = false,
  context,
  currentLeaseRent,
}: {
  organizationId: string;
  /** Of whoever reads when its rent was set. */
  zone?: string;
  unitId: string;
  searchParams?: Search;
  subjectLabel?: string;
  propertyLevel?: boolean;
  /**
   * Navigation surface for the picker/filter forms. Defaults to the legacy
   * `/rent-comps` behaviour; property-scoped surfaces preserve the selected
   * property and offer only that property's units.
   */
  context?: CompsNavContext;
  currentLeaseRent?: number | null;
}) {
  const units = await listPricingUnits(organizationId);
  const requestedContext = context ?? legacyContext(unitId);
  const unit =
    isCompsSurface(requestedContext.surface) &&
    (!requestedContext.unitId || requestedContext.unitId === unitId)
      ? resolveContextUnit(units, { ...requestedContext, unitId })
      : null;
  if (!unit)
    return (
      <EmptyState
        title="This unit isn’t available for pricing"
        action="Go to property"
        href="/properties"
      />
    );

  const nav: CompsNavContext =
    context && context.surface !== 'legacy'
      ? { ...context, unitId: unit.id }
      : legacyContext(unit.id);
  const scopedUnits = nav.surface === 'legacy' ? units : unitsForProperty(units, nav.propertyId);
  const pickerUnits = scopedUnits.map((candidate) => ({
    id: candidate.id,
    label: `${unitLabel(candidate.property, candidate)}${candidate.status === 'VACANT' ? ' (vacant)' : ''}`,
  }));
  const formAction = compsSurfacePath(nav);
  const formPropertyId =
    nav.surface === 'rent-analysis' ? (nav.propertyId ?? unit.property.id) : undefined;

  const params = Object.fromEntries(
    Object.keys(searchParams).map((key) => [key, first(searchParams[key])]),
  );
  const settings = await compsSettings(organizationId);
  const subject = subjectFacts(unit, settings.radiusMiles);
  const filters = parseFilters(params, subject);
  const label = subjectLabel ?? unitLabel(unit.property, unit);
  const listedRent = unit.listedRent === null ? null : Number(unit.listedRent);
  const marketRent = unit.marketRent === null ? null : Number(unit.marketRent);

  let result: Awaited<ReturnType<typeof fetchComps>> | null = null;
  let failure: string | null = null;
  try {
    result = await fetchComps(organizationId, unit.id, subject, filters);
  } catch (error) {
    failure = error instanceof Error ? error.message : 'Comps could not be loaded.';
  }

  const status = statusLabel[unit.status as keyof typeof statusLabel];
  const appliedNote =
    unit.marketRentSetAt && unit.marketRentSetByName
      ? `Market rent set by ${unit.marketRentSetByName} on ${formatDate(dateIn(zone, unit.marketRentSetAt))}.`
      : null;

  return (
    <div className={styles.panel}>
      <Card>
        <div className={styles.subject}>
          <div>
            <h2>Rent comps</h2>
            <p className="muted">
              {bedBath({ bedrooms: unit.bedrooms, bathrooms: subject.bathrooms })}
              {unit.squareFeet ? ` · ${unit.squareFeet.toLocaleString('en-US')} sqft` : ''}
            </p>
            <div className={styles.subjectFacts}>
              <Badge tone={unit.status === 'OCCUPIED' ? 'success' : 'neutral'}>
                {status ?? 'Archived'}
              </Badge>
              <span>
                Listed rent{' '}
                <strong>{listedRent === null ? 'Not set' : formatMoney(listedRent)}</strong>
                {listedRent === null ? '' : ' / month'}
              </span>
              {listedRent !== null && unit.squareFeet ? (
                <span className="muted">${(listedRent / unit.squareFeet).toFixed(2)} / sqft</span>
              ) : null}
            </div>
          </div>
          <div className={styles.subjectActions}>
            {!propertyLevel && (
              <UnitPicker
                unitId={unit.id}
                action={formAction}
                propertyId={formPropertyId}
                filters={nav.surface === 'legacy' ? undefined : filters}
                units={pickerUnits}
              />
            )}
            <form action={refreshCompsAction}>
              <input type="hidden" name="unitId" value={unit.id} />
              <button className="btn btn-ghost btn-sm">Refresh comps</button>
            </form>
          </div>
        </div>
        <div className={styles.subjectFilters}>
          <FilterBar
            unitId={unit.id}
            filters={filters}
            action={formAction}
            propertyId={formPropertyId}
          />
        </div>
      </Card>
      {nav.surface === 'rent-analysis' && (
        <Link
          className="btn btn-secondary"
          href={buildCompsHref({ ...nav, surface: 'listing' }, filters)}
        >
          Open in Listing
        </Link>
      )}
      {failure || !result ? (
        <Alert tone="warning">
          <div>
            <strong>Comps unavailable</strong>
            <br />
            {failure}
            <WayTo page="/integrations">
              {' '}
              Check the rent comps provider in <Link href="/integrations">Integrations</Link>.
            </WayTo>
          </div>
        </Alert>
      ) : (
        <>
          <CompsWorkbench
            key={`${unit.id}:${JSON.stringify(filters)}:${result.fetchedAt.getTime()}`}
            unitId={unit.id}
            unitLabel={label}
            rows={result.rows}
            radiusMiles={filters.radiusMiles}
            subjectSqft={unit.squareFeet}
            listedRent={listedRent}
            currentLeaseRent={currentLeaseRent}
            propertyId={unit.property.id}
            marketRent={marketRent}
            providerName={result.providerName}
            syncedAt={result.fetchedAt.toLocaleString('en-US', { timeZone: 'UTC' }) + ' UTC'}
            cached={result.cached}
            appliedNote={appliedNote}
            resetHref={buildCompsHref(nav)}
            propertyLevel={propertyLevel}
            occupied={unit.status === 'OCCUPIED'}
          />
        </>
      )}
    </div>
  );
}
