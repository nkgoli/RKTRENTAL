import { scopeQuery, type ScopeFilter } from '@/lib/workspace/scope';

/** Where an applicant is shown, with a word about what was done, keeping the property/unit scope. */
export function applicationsRedirectUrl(
  applicationId: string,
  notice: string,
  scope: ScopeFilter,
): string {
  const query = scopeQuery(scope);
  query.set('applicant', applicationId);
  if (notice) query.set('notice', notice);
  return '/applications?' + query.toString();
}
