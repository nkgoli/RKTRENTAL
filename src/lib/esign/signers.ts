/** Who has to sign a lease, and what still keeps them from signing online. Safe in the browser. */

const same = (a: string | null | undefined, b: string | null | undefined) =>
  a?.trim().toLowerCase() === b?.trim().toLowerCase();

export type LandlordSigner = {
  name: string;
  email: string;
  role?: string;
  /** Whoever is looking at this signs for the landlord themselves. */
  you?: boolean;
};

/** What a signature stands for. It names the landlord when somebody else signs for them. */
export const signingAs = (role: string | undefined, name: string, landlord?: string | null) => {
  if (role !== 'OWNER') return 'Tenant';
  return !landlord?.trim() || same(landlord, name)
    ? 'Landlord'
    : `Landlord, for ${landlord.trim()}`;
};

/** The property's owner signs for the landlord. Null when they can. */
export function landlordProblem(
  owner: LandlordSigner | null | undefined,
  landlordEmail: string | null | undefined,
): string | null {
  if (!owner) return 'No owner on this property';
  if (owner.role && !['OWNER', 'MANAGER'].includes(owner.role)) return 'No owner on this property';
  if (landlordEmail?.trim() && !same(landlordEmail, owner.email))
    return `Landlord email is not ${owner.email}`;
  return null;
}

/** Null when this tenant can sign from their own account. */
export function tenantProblem(
  tenant: {
    email: string | null;
    user?: { role: string; organizationId: string; email: string } | null;
  },
  organizationId: string,
): string | null {
  const { user } = tenant;
  if (!user || user.role !== 'TENANT' || user.organizationId !== organizationId)
    return 'No tenant account';
  return same(tenant.email, user.email) ? null : 'Email differs from their account';
}
