import { unitLabel, unitName } from '@/lib/properties/format';
import type { Resident } from './reported';

/** Where a repair is: in a home, or in no home at all, like a hall, a roof or a boiler. */
export type Where = { unitId: string } | { propertyId: string };

export const WHOLE = 'Whole building';

type Unit = { number: string; isImplicit: boolean };

/** "Maple Court · Unit 4B" or "Maple Court · Whole building". A house goes by its own name. */
export const whereLabel = (property: { name: string }, unit: Unit | null): string =>
  unit ? unitLabel(property, unit) : `${property.name} · ${WHOLE}`;

type At = { property: { id: string; name: string }; unit: Unit | null };

/** "Unit 4B → Whole building", with the names of the buildings where those differ. */
export function movedText(from: At, to: At): string {
  const same = from.property.id === to.property.id;
  const name = ({ property, unit }: At) =>
    same ? (unit ? unitName(unit.number) : WHOLE) : whereLabel(property, unit);
  return `${name(from)} → ${name(to)}`;
}

/** As a form holds it: "unit:" or "property:", and its id. */
export const whereValue = (at: { unitId: string | null; propertyId: string }): string =>
  at.unitId ? `unit:${at.unitId}` : `property:${at.propertyId}`;

export function parseWhere(value: string): Where | null {
  const [, kind, id] = /^(unit|property):(.+)$/.exec(value) ?? [];
  if (!id) return null;
  return kind === 'unit' ? { unitId: id } : { propertyId: id };
}

/** A building as a repair's form offers it. */
export type RepairBuilding = {
  id: string;
  name: string;
  /** Whether something can be about all of it. A house is no more than its one home. */
  whole: boolean;
  homes: { id: string; name: string; tenants: Resident[] }[];
};

/** Which building a place is in, and which home of it. */
export function findWhere(buildings: readonly RepairBuilding[], value: string) {
  const at = parseWhere(value);
  if (!at) return null;
  for (const building of buildings) {
    if ('propertyId' in at) {
      if (building.id === at.propertyId) return { building, home: null };
      continue;
    }
    const home = building.homes.find(({ id }) => id === at.unitId);
    if (home) return { building, home };
  }
  return null;
}

/**
 * What the form for a new repair starts with: the home or the building it was opened for, or the only
 * one there is. Empty where somebody has to choose. Null for what isn't theirs.
 */
export function startsAt(
  buildings: readonly RepairBuilding[],
  { propertyId, unitId, whole }: { propertyId?: string; unitId?: string; whole?: boolean },
): string | null {
  const offered = propertyId ? buildings.filter(({ id }) => id === propertyId) : buildings;
  if (propertyId && !offered.length) return null;
  if (unitId) {
    const value = whereValue({ unitId, propertyId: '' });
    return findWhere(offered, value) ? value : null;
  }
  const [building, another] = offered;
  if (!building || another) return '';
  if (building.whole) return whole ? whereValue({ unitId: null, propertyId: building.id }) : '';
  return building.homes.length === 1
    ? whereValue({ unitId: building.homes[0].id, propertyId: building.id })
    : '';
}

/** Who can have told of a repair: whoever lives there, and everybody else in the building. */
export function neighbors(at: ReturnType<typeof findWhere>): {
  here: Resident[];
  others: Resident[];
} {
  const here = at?.home?.tenants ?? [];
  const others = new Map(
    (at?.building.homes ?? []).flatMap(({ tenants }) =>
      tenants.map((tenant) => [tenant.id, tenant] as const),
    ),
  );
  for (const { id } of here) others.delete(id);
  return {
    here,
    others: [...others.values()].sort((a, b) => a.name.localeCompare(b.name)),
  };
}
