import { AREAS, may, type Area } from './areas';
import type { AuthSession } from './session';

/** Which side of the door somebody is on. */
export type Side = 'LANDLORD' | 'TENANT';

/** Somebody who looks at what both sides share, or adds to it. */
export type Person = {
  organizationId: string;
  side: Side;
  /** Of the login of somebody on the team, or of the tenant. */
  id: string;
  name: string;
};

/** Everybody on the team stands for the landlord, or only those who work on one of the `areas`. */
export function personOf(
  session: Pick<
    AuthSession,
    'organizationId' | 'role' | 'areas' | 'subjectId' | 'tenantId' | 'name'
  >,
  areas: readonly Area[] = AREAS,
): Person | null {
  const { organizationId, role, subjectId, tenantId, name } = session;
  if (may(session, ...areas)) return { organizationId, side: 'LANDLORD', id: subjectId, name };
  if (role === 'TENANT' && tenantId) return { organizationId, side: 'TENANT', id: tenantId, name };
  return null;
}
