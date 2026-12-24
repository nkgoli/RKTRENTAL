export function maintenanceReturn(value?: string) {
  if (
    !value ||
    !/^\/(?:maintenance|tenants\/[^/?#]+|properties|properties\/[^/?#]+\/maintenance)(?:[?#]|$)/.test(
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
    : /^\/properties(?:[?#]|$)/.test(returnTo)
      ? 'Homes'
      : 'Repairs';
export const returnText = (returnTo: string) => `Back to ${returnLabel(returnTo).toLowerCase()}`;

export function maintenanceFormHref(
  propertyId?: string,
  unitId?: string,
  returnTo = '/maintenance',
  requestId?: string,
) {
  const query = new URLSearchParams({ returnTo });
  if (propertyId) query.set('propertyId', propertyId);
  if (unitId) query.set('unitId', unitId);
  return `/maintenance/${requestId ? `${encodeURIComponent(requestId)}/edit` : 'new'}?${query}`;
}
