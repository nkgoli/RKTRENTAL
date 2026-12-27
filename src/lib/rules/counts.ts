import type { Prisma, PrismaClient } from '@prisma/client';
import { homeName } from '@/lib/homes/plan';
import { startOfUtcDay } from '@/lib/ledger/core';
import { currentLease, hasStarted, onLease } from '@/lib/leases/current';
import { stayLease, stayWith } from '@/lib/leases/tenancy';
import type { NoticeTenant } from '@/lib/notifications/notices';
import type { RuleNews, RuleText, Where } from './core';

/** Which leases a house rule counts for, and which rules a lease has. */

type Client = PrismaClient | Prisma.TransactionClient;

/** What is read of a rule. */
export const ruleRow = {
  id: true,
  propertyId: true,
  leaseId: true,
  title: true,
  text: true,
  startsOn: true,
  version: true,
  changedAt: true,
  told: true,
  noticedAt: true,
  removedAt: true,
  createdAt: true,
  files: {
    select: { id: true, name: true, mimeType: true, sizeBytes: true },
    orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
  },
} as const satisfies Prisma.HouseRuleSelect;
export type RuleRow = Prisma.HouseRuleGetPayload<{ select: typeof ruleRow }>;

const dayOf = (date: Date) => date.toISOString().slice(0, 10);
export const textOf = ({ id, title, text, startsOn, files }: RuleRow): RuleText => ({
  id,
  title,
  text,
  startsOn: dayOf(startsOn),
  files: files.map((file) => ({ ...file, sizeBytes: Number(file.sizeBytes) })),
});

const { compare } = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' });
export const byTitle = (a: Pick<RuleRow, 'title'>, b: Pick<RuleRow, 'title'>) =>
  compare(a.title, b.title);

const contact = {
  id: true,
  name: true,
  email: true,
  emailRemindersEnabled: true,
  user: { select: { email: true, emailNotificationsEnabled: true, passwordHash: true } },
  agreementParties: {
    where: { signedAt: { not: null } },
    select: { signedAt: true, agreement: { select: { leaseId: true } } },
  },
} as const satisfies Prisma.TenantSelect;

/** A home with its leases. Of drafts, at most the one that is asked for. */
const homeRow = (draft?: string) =>
  ({
    number: true,
    isImplicit: true,
    property: { select: { id: true, name: true } },
    leases: {
      where: { OR: [{ status: { not: 'DRAFT' } }, ...(draft ? [{ id: draft }] : [])] },
      select: {
        ...stayLease,
        createdAt: true,
        signedAt: true,
        tenants: {
          select: { ...onLease.select, addedAt: true, tenant: { select: contact } },
          orderBy: [{ isPrimary: 'desc' }, { tenant: { name: 'asc' } }, { tenantId: 'asc' }],
        },
      },
    },
  }) as const satisfies Prisma.UnitSelect;
type HomeRow = Prisma.UnitGetPayload<{ select: ReturnType<typeof homeRow> }>;

/** Somebody on such a lease. */
export type Renter = NoticeTenant & {
  id: string;
  /** Since when they rent it. What was said earlier was never said to them. */
  since: Date;
  /** When they last signed for it in the app, which shows the rules beside the signatures. */
  signedAt: Date | null;
};
/** Whether somebody still has to hear what a rule says now. Whoever has signed since has read it. */
export const isUntold = (
  { signedAt }: Pick<Renter, 'signedAt'>,
  { changedAt }: Pick<RuleRow, 'changedAt'>,
) => !signedAt || signedAt <= changedAt;

/** A lease that somebody lives under today, or that comes next. */
export type Rented = {
  /** Of the lease. */
  id: string;
  propertyId: string;
  building: string;
  /** "Maple Court 1A" */
  home: string;
  /** This lease and those it renews, or that renew it. */
  stay: string[];
  tenants: Renter[];
};

function rentedIn({ property, leases, ...unit }: HomeRow, now: Date): Rented[] {
  // One that is still to be signed has the rules it will have.
  const all = leases.map((lease) =>
    lease.status === 'DRAFT' ? { ...lease, status: 'ACTIVE' as const } : lease,
  );
  const active = all.filter(({ status }) => status === 'ACTIVE');
  const current = currentLease(active, now);
  return active
    .filter((lease) => lease === current || !hasStarted(lease, now))
    .sort((a, b) => a.startDate.getTime() - b.startDate.getTime())
    .map(({ id, tenants }) => {
      const leasesOfStay = stayWith(all, id);
      const stay = leasesOfStay.map((lease) => lease.id);
      return {
        id,
        propertyId: property.id,
        building: property.name,
        home: homeName({ ...unit, property }),
        stay,
        tenants: tenants.map(({ tenantId, tenant: { agreementParties, ...tenant } }) => {
          const begun = leasesOfStay.flatMap((lease) => {
            const own = lease.tenants.find((one) => one.tenantId === tenantId);
            const since = [lease.createdAt, lease.signedAt, own?.addedAt];
            return own ? [Math.max(...since.map((time) => time?.getTime() ?? 0))] : [];
          });
          const signed = agreementParties.flatMap(({ signedAt, agreement }) =>
            signedAt && stay.includes(agreement.leaseId) ? signedAt.getTime() : [],
          );
          return {
            ...tenant,
            since: new Date(Math.min(...begun)),
            signedAt: signed.length ? new Date(Math.max(...signed)) : null,
          };
        }),
      };
    });
}

/** Everybody who rents from a landlord today, or has signed for it, home by home. */
export async function rentedHomes(
  client: Client,
  organizationId: string,
  now: Date,
): Promise<Rented[]> {
  const units = await client.unit.findMany({
    where: { organizationId, leases: { some: { status: 'ACTIVE' } } },
    select: homeRow(),
  });
  return units.flatMap((unit) => rentedIn(unit, now)).sort((a, b) => compare(a.home, b.home));
}

/** The home of one lease. None for a lease that is over, or that another one has taken over from. */
export async function homeWith(
  client: Client,
  organizationId: string,
  leaseId: string,
  now: Date,
): Promise<Rented | null> {
  const unit = await client.unit.findFirst({
    where: { organizationId, leases: { some: { id: leaseId } } },
    select: homeRow(leaseId),
  });
  return (unit && rentedIn(unit, now).find(({ id }) => id === leaseId)) ?? null;
}

export const countsFor = (
  { propertyId, leaseId, removedAt }: Where & Pick<RuleRow, 'removedAt'>,
  home: Pick<Rented, 'propertyId' | 'stay'>,
): boolean =>
  !removedAt &&
  (leaseId ? home.stay.includes(leaseId) : !propertyId || propertyId === home.propertyId);

/** The rules that count in a home. */
export async function rulesIn(
  client: Client,
  organizationId: string,
  { propertyId, stay }: Pick<Rented, 'propertyId' | 'stay'>,
): Promise<RuleRow[]> {
  const rules = await client.houseRule.findMany({
    where: {
      organizationId,
      removedAt: null,
      OR: [{ propertyId: null, leaseId: null }, { propertyId }, { leaseId: { in: stay } }],
    },
    select: ruleRow,
  });
  return rules.sort(byTitle);
}

/** The same for one lease, as its tenants read them. */
export async function rulesOf(
  client: Client,
  organizationId: string,
  leaseId: string,
  now = new Date(),
): Promise<RuleText[]> {
  const home = await homeWith(client, organizationId, leaseId, now);
  return home ? (await rulesIn(client, organizationId, home)).map(textOf) : [];
}

const DAY_MS = 86_400_000;
const NEWS_MS = 14 * DAY_MS;

/** What is new to somebody who lives there: until it counts, and for two weeks after it was said. */
export async function ruleNews(
  client: Client,
  organizationId: string,
  leaseId: string,
  tenantId: string,
  now = new Date(),
): Promise<RuleNews[]> {
  const home = await homeWith(client, organizationId, leaseId, now);
  const reader = home?.tenants.find(({ id }) => id === tenantId);
  if (!home || !reader) return [];
  return (await rulesIn(client, organizationId, home))
    .filter(
      (rule) =>
        isUntold(reader, rule) &&
        (rule.startsOn > startOfUtcDay(now) || now.getTime() - rule.changedAt.getTime() < NEWS_MS),
    )
    .map(({ id, title, startsOn, createdAt, changedAt }) => ({
      id,
      title,
      startsOn: dayOf(startsOn),
      // Put right within a day, it is still a new one.
      changed: changedAt.getTime() - createdAt.getTime() > DAY_MS,
    }));
}
