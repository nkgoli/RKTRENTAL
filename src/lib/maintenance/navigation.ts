export function maintenanceReturn(value?: string) {
  if (
    !value ||
    !/^\/(?:maintenance|tenants\/[^/?#]+|properties\/[^/?#]+\/maintenance)(?:[?#]|$)/.test(value) ||
    value.includes('\\')
  )
    return '/maintenance';
  return value;
}
const toTenant = (returnTo: string) => returnTo.startsWith('/tenants/');

/** The way back from a request: to the list, or to the tenant it was opened from. */
export const returnLabel = (returnTo: string) => (toTenant(returnTo) ? 'Tenant' : 'Maintenance');
export const returnText = (returnTo: string) =>
  toTenant(returnTo) ? 'Back to tenant' : 'Back to repair requests';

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
