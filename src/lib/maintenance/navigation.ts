import type { ScopeFilter } from '@/lib/workspace/scope';

export function maintenanceReturn(value?: string) {
  if (
    !value ||
    !/^\/(?:maintenance|dashboard|tenants\/[^/?#]+|properties|properties\/[^/?#]+\/maintenance)(?:[?#]|$)/.test(
      value,
    ) ||
    value.includes('\\')
  )
    return '/maintenance';
  return value;
}

/** The way back from a repair: to the list, or to the tenant or the home it was opened from. */
export const returnLabel = (returnTo: string) =>
  returnTo.startsWith('/tenants/')
    ? 'Tenant'
    : returnTo.startsWith('/dashboard')
      ? 'Today'
      : /^\/properties(?:[?#]|$)/.test(returnTo)
        ? 'Homes'
        : 'Repairs';
export const returnText = (returnTo: string) => `Back to ${returnLabel(returnTo).toLowerCase()}`;

/** A repair's own page, wherever it is by now. */
export const repairHref = (id: string, returnTo = '/maintenance') =>
  `/maintenance/${encodeURIComponent(id)}/edit?${new URLSearchParams({ returnTo })}`;

/** The form for a new one, with what is known already. */
export function newRepairHref(
  {
    propertyId,
    unitId,
    whole,
    tenantId,
  }: ScopeFilter & {
    /** About the building itself, and no home of it. */
    whole?: boolean;
    /** Who told of it. */
    tenantId?: string;
  } = {},
  returnTo = '/maintenance',
) {
  const query = new URLSearchParams({ returnTo });
  if (propertyId) query.set('propertyId', propertyId);
  if (unitId) query.set('unitId', unitId);
  if (whole) query.set('whole', '1');
  if (tenantId) query.set('tenantId', tenantId);
  return `/maintenance/new?${query}`;
}
