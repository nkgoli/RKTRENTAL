import { unitName } from '@/lib/properties/format';
import { parseLeaseDate, parseMoney } from '@/lib/leases/core';

/** How values read inside a lease: $1,775.00, March 1, 2027, 1st, "Ana, Ben, and Cy". */

/** 1st, 2nd, 3rd, 4th … */
export function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  return `${day}${({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[day % 10] ?? 'th'}`;
}

export const longDate = (date: Date): string =>
  date.toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

/** "March 1, 2027" for an ISO date, or '' while it is not a date. */
export function dateText(value: string | undefined): string {
  const date = parseLeaseDate(value ?? '');
  return date ? longDate(date) : '';
}

/** "$1,775.00" for a typed amount, or '' while it is not money. */
export function amountText(value: string | undefined): string {
  const money = parseMoney(value ?? '');
  return money === null
    ? ''
    : Number(money).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

/** "Ana, Ben, and Cy" */
export const listText = (items: string[]): string =>
  new Intl.ListFormat('en-US', { style: 'long', type: 'conjunction' }).format(items);

/** The primary tenant first, then the rest in the order they were added. */
export function namesInOrder(
  tenants: { id: string; name: string }[],
  tenantIds: string[],
  primaryTenantId: string,
): string {
  const ids = [...tenantIds].sort(
    (a, b) => Number(b === primaryTenantId) - Number(a === primaryTenantId),
  );
  return listText(
    ids.flatMap((id) => tenants.filter((tenant) => tenant.id === id).map((tenant) => tenant.name)),
  );
}

/** The names in a typed or joined list, such as "Ana, Ben and Cy". */
const namesIn = (list: string): string[] =>
  list
    .split(/[,;\n]|\s(?:and|&)\s/i)
    .map((name) => name.trim())
    .filter(Boolean);

/** Occupants who are tenants as well. The lease lists occupants as "other than Tenant". */
export function listedTwice(occupants: string, tenantNames: string): string[] {
  const tenants = namesIn(tenantNames).map((name) => name.toLowerCase());
  return namesIn(occupants).filter((name) => tenants.includes(name.toLowerCase()));
}

/** The occupants without the tenants, left as typed when no tenant is among them. */
export function onlyOccupants(occupants: string, tenantNames: string): string {
  const twice = listedTwice(occupants, tenantNames);
  return twice.length
    ? namesIn(occupants)
        .filter((name) => !twice.includes(name))
        .join(', ')
    : occupants;
}

/** "25 Oak Avenue, Unit 3A, Austin, TX 78701"; a single home has no unit number. */
export const addressText = (
  property: { street: string; city: string; state: string; postalCode: string },
  unitNumber?: string | null,
): string =>
  [
    property.street,
    unitNumber ? unitName(unitNumber) : '',
    property.city,
    `${property.state} ${property.postalCode}`.trim(),
  ]
    .filter(Boolean)
    .join(', ');

type Home = {
  property: Parameters<typeof addressText>[0] & { name: string };
  number: string;
  isImplicit: boolean;
};
/** Where a home stands: "25 Oak Avenue, Unit 3A, Austin, TX 78701" */
export const homeAddress = ({ property, number, isImplicit }: Home): string =>
  addressText(property, isImplicit ? null : number);
/** The same with the name of its building. Many a single house goes by its street alone. */
export const placeText = (home: Home): string =>
  [home.property.name !== home.property.street && home.property.name, homeAddress(home)]
    .filter(Boolean)
    .join(', ');
