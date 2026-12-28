import type { ScopeFilter } from '@/lib/workspace/scope';

/**
 * Where an applicant is shown, with a word about what was done, keeping the property/unit scope.
 * Without one, it is the list. Safe in the browser.
 */
export function applicationsRedirectUrl(
  applicationId: string | null,
  notice: string,
  { propertyId, unitId }: ScopeFilter,
): string {
  const query = new URLSearchParams({
    ...(propertyId && { propertyId }),
    ...(unitId && { unitId }),
  });
  if (applicationId) query.set('applicant', applicationId);
  if (notice) query.set('notice', notice);
  return '/applications?' + query.toString();
}
