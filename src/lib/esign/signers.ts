import { mailProblem, type MailStatus } from '@/lib/mail/status';

/** Who has to sign a lease, and what still keeps them from signing online. Safe in the browser. */

const same = (a: string | null | undefined, b: string | null | undefined) =>
  a?.trim().toLowerCase() === b?.trim().toLowerCase();

/** Whether a signed copy names exactly these people. */
export const namesThem = (signers: readonly string[], people: readonly string[]): boolean =>
  signers.length === people.length && signers.every((id) => people.includes(id));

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

/** Null when this tenant can sign from their own account, or will be given one with the lease. */
export function tenantProblem(
  tenant: {
    email: string | null;
    user?: {
      role: string;
      organizationId: string;
      email: string;
      passwordHash?: string | null;
    } | null;
  },
  organizationId: string,
  {
    invites = false,
    taken = false,
  }: {
    /** Emails go out: whoever never signed in gets a login with the lease. */
    invites?: boolean;
    /** Somebody else signs in with this tenant's email. */
    taken?: boolean;
  } = {},
): string | null {
  const { user } = tenant;
  const account = user?.role === 'TENANT' && user.organizationId === organizationId ? user : null;
  if (invites && !account?.passwordHash) {
    if (!tenant.email?.trim()) return 'No email';
    return taken ? 'Email used by another login' : null;
  }
  if (!account) return 'No login';
  return same(tenant.email, account.email) ? null : 'Email differs from their login';
}

/** Somebody who has to sign, after an email to them was tried. */
export type EmailedSigner = {
  /** Null for the landlord. */
  tenantId: string | null;
  name: string;
  /** The last email they got about this lease. */
  mail: MailStatus | null;
  /** They had it already, so nothing was sent this time. */
  before?: boolean;
  /** Why they got none this time. */
  problem?: string;
};

/** What went wrong with the emails, for whoever sent them. Null when nothing did. */
export function emailProblem(emailed: EmailedSigner[]): string | null {
  for (const { name, mail, problem } of emailed) {
    const wrong = problem ?? mailProblem(mail, name);
    if (wrong) return wrong;
  }
  return null;
}
