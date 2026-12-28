import { isSigned } from '@/lib/esign/types';
import { OPEN, type ApplicationStatus } from '@/lib/screening/policy';

/** Those who still wait for an answer although the home has gone to somebody else. */

type Applied = {
  status: ApplicationStatus;
  applicantName: string;
  applicantEmail: string | null;
  promotedTenantId: string | null;
  appliedAt: Date;
};
type Taken = {
  status: string;
  eSignStatus: string;
  startDate: Date;
  signedAt: Date | null;
  createdAt: Date;
  tenants: { tenant: { id: string; name: string; email: string | null } }[];
};

/** Whoever applied before that has long found another home. */
const DAYS = 90;
const DAY = 86_400_000;
const same = (a: string | null, b: string | null) =>
  Boolean(a?.trim()) && a?.trim().toLowerCase() === b?.trim().toLowerCase();
/** One that was signed elsewhere can be written down long after it began. */
const signedOn = ({ signedAt, createdAt, startDate }: Taken) =>
  signedAt ?? (createdAt < startDate ? createdAt : startDate);

/** `leases` are those of the home. `since` is the day it was gone. */
export function leftOver<One extends Applied>(
  applications: readonly One[],
  leases: readonly Taken[],
  now: Date,
): { people: One[]; since: Date } | null {
  const taken = leases.filter((one) => one.status === 'ACTIVE' && isSigned(one.eSignStatus));
  const ended = new Set<Taken>();
  const people = applications.filter((one) => {
    if (!OPEN.includes(one.status)) return false;
    if (one.appliedAt.getTime() < now.getTime() - DAYS * DAY) return false;
    // Whoever applied after it began wants the home for the time after it.
    const instead = taken.filter(
      (lease) => signedOn(lease) > one.appliedAt || lease.startDate > one.appliedAt,
    );
    // A lease can be written for somebody without choosing them first.
    const theirs = instead.some(({ tenants }) =>
      tenants.some(
        ({ tenant: { id, name, email } }) =>
          id === one.promotedTenantId ||
          same(one.applicantEmail, email) ||
          same(one.applicantName, name),
      ),
    );
    if (theirs || !instead.length) return false;
    for (const lease of instead) ended.add(lease);
    return true;
  });
  const [since] = [...ended].map(signedOn).sort((a, b) => b.getTime() - a.getTime());
  return since ? { people, since } : null;
}
