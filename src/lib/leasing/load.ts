import type { Prisma, PrismaClient } from '@prisma/client';
import { FROM_LISTING } from '@/lib/applications/invitation-policy';
import { invitationLinkConfigurationError } from '@/lib/applications/link-config';
import { invitationDeliveryState, stageOf, stageSelect } from '@/lib/applications/pipeline';
import type { Viewer } from '@/lib/auth/areas';
import { db } from '@/lib/db/client';
import { isSigned } from '@/lib/esign/types';
import { loadHomes } from '@/lib/homes/load';
import { allHomes } from '@/lib/homes/look';
import type { Home } from '@/lib/homes/types';
import { nextLeaseStart } from '@/lib/leases/core';
import { lastDay } from '@/lib/leases/current';
import { toCents } from '@/lib/ledger/core';
import { landlordHref } from '@/lib/listings/core';
import { openListings } from '@/lib/listings/offered';
import { questionsOn } from '@/lib/listings/questions';
import { dayIn } from '@/lib/reader-day';
import { OUT } from '@/lib/screening/policy';
import { canOrderReport, connectionsOf } from '@/lib/screening/review';
import { lastLeases, reportFacts, rulesOf } from './applicants';
import { isToFill, isToRenew } from './steps';
import type { Applicant, Invited, Leasing, Opening, Paper } from './types';

const day = (date: Date) => date.toISOString().slice(0, 10);

const applicant = {
  id: true,
  unitId: true,
  applicantName: true,
  applicantEmail: true,
  applicationGroupId: true,
  monthlyIncome: true,
  moveInDate: true,
  appliedAt: true,
  decidedAt: true,
  ...stageSelect,
  reports: { ...stageSelect.reports, select: { status: true, summary: true } },
} satisfies Prisma.ApplicationSelect;

const paper = {
  id: true,
  unitId: true,
  status: true,
  startDate: true,
  endDate: true,
  term: true,
  monthlyRent: true,
  eSignStatus: true,
  tenants: {
    select: { tenant: { select: { name: true } } },
    orderBy: [{ isPrimary: 'desc' }, { tenant: { name: 'asc' } }],
  },
  agreements: {
    where: { supersededAt: null },
    select: { signedAt: true, parties: { select: { signedAt: true } } },
    orderBy: { version: 'desc' },
    take: 1,
  },
} satisfies Prisma.LeaseSelect;
type PaperRow = Prisma.LeaseGetPayload<{ select: typeof paper }>;

function paperOf(row: PaperRow): Paper {
  const [agreement] = row.agreements;
  const parties = agreement?.parties ?? [];
  const names = row.tenants.map(({ tenant }) => tenant.name);
  return {
    id: row.id,
    who: names.length > 1 ? `${names[0]} +${names.length - 1}` : (names[0] ?? ''),
    rentCents: toCents(row.monthlyRent),
    from: day(row.startDate),
    to: row.term === 'MONTHLY' ? null : day(row.endDate),
    state:
      row.status === 'DRAFT'
        ? 'draft'
        : isSigned(row.eSignStatus) || agreement?.signedAt
          ? 'signed'
          : row.eSignStatus === 'DECLINED'
            ? 'declined'
            : row.eSignStatus === 'NOT_SENT'
              ? 'unsent'
              : 'sent',
    signed: parties.filter(({ signedAt }) => signedAt).length,
    of: parties.length,
  };
}

const INVITED = {
  submitted: 'sent',
  expired: 'expired',
  'not-sent': 'unsent',
  sandbox: 'unsent',
  accepted: 'sent',
  failed: 'failed',
  uncertain: 'unknown',
} satisfies Record<string, Invited['state']>;

/**
 * The homes to find tenants for and the leases to renew, each with how far it is. With `asked`, that
 * home is among them even if its lease has a while to run.
 */
export async function loadLeasing(
  who: Viewer,
  now = new Date(),
  { asked, client = db }: { asked?: string; client?: PrismaClient } = {},
): Promise<Leasing> {
  const { organizationId, zone } = who;
  const homes = await loadHomes(who, now, { client });
  const { today } = homes;
  const buildingOf = new Map(
    homes.buildings.flatMap(({ id, name, homes: own }) =>
      own.map((home) => [home.id, { id, name }] as const),
    ),
  );
  const groupOf = (home: Home): Opening['group'] | null => {
    if (isToFill(home)) return 'fill';
    if (isToRenew(home, today)) return 'renew';
    // Its new tenants are in, and the others who wanted it don't know that yet.
    if (home.leftOver) return 'fill';
    return home.id === asked ? 'renew' : null;
  };
  const listed = allHomes(homes).flatMap((home) => {
    const group = groupOf(home);
    return group ? [{ home, group }] : [];
  });
  const ids = listed.map(({ home }) => home.id);
  const toFill = listed.flatMap(({ home, group }) => (group === 'fill' ? [home.id] : []));
  /** The lease that comes next, once one is being written, or the one that has just begun. */
  const nextOf = (home: Home, group: Opening['group']) => {
    const { lease, starts, draft } = home;
    if (group === 'fill' && !isToFill(home)) return lease!.id;
    return (
      starts?.id ??
      lease?.next?.id ??
      (draft && draft.renews === (group === 'renew') ? draft.id : null)
    );
  };
  const papers = listed.flatMap(({ home, group }) => nextOf(home, group) ?? []);

  const inHome = { organizationId, unitId: { in: toFill } };
  const last = await lastLeases(organizationId, ids, now, client);
  /** From when on somebody could be asked for a home. */
  const sinceOf = (unitId: string) => last.get(unitId)?.startDate ?? new Date(0);
  const [
    organization,
    listings,
    questions,
    units,
    applications,
    connections,
    invitations,
    leases,
    rules,
  ] = await Promise.all([
    client.organization.findUniqueOrThrow({
      where: { id: organizationId },
      select: { listingSlug: true },
    }),
    openListings(organizationId, toFill, client, zone),
    questionsOn(organizationId, toFill, sinceOf, client, zone),
    client.unit.findMany({
      where: { organizationId, id: { in: ids } },
      select: { id: true, listedRent: true, marketRent: true },
    }),
    client.application.findMany({
      where: { ...inHome, status: { notIn: OUT } },
      select: applicant,
      orderBy: [{ appliedAt: 'asc' }, { id: 'asc' }],
    }),
    connectionsOf(organizationId, client),
    client.applicationInvitation.findMany({
      where: { ...inHome, submittedAt: null },
      select: {
        id: true,
        unitId: true,
        applicantName: true,
        draftName: true,
        createdBy: true,
        createdAt: true,
        submittedAt: true,
        expiresAt: true,
        generation: true,
        attempts: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { generation: true, status: true, createdAt: true },
        },
      },
      orderBy: { createdAt: 'asc' },
    }),
    client.lease.findMany({ where: { organizationId, id: { in: papers } }, select: paper }),
    rulesOf(organizationId, client),
  ]);
  const providers = connections.map(({ provider }) => provider);
  const unitOf = new Map(units.map((unit) => [unit.id, unit]));
  const leaseOf = new Map(leases.map((lease) => [lease.id, lease]));
  const applicationsOf = Map.groupBy(applications, ({ unitId }) => unitId);
  const invitationsOf = Map.groupBy(invitations, ({ unitId }) => unitId);

  return {
    today,
    rules,
    noInvites: invitationLinkConfigurationError(),
    page: organization.listingSlug && landlordHref(organization.listingSlug),
    any: homes.buildings.length > 0,
    openings: listed.map(({ home, group }): Opening => {
      const before = last.get(home.id);
      const since = sinceOf(home.id);
      const { listedRent, marketRent } = unitOf.get(home.id)!;
      const ask = listedRent ?? marketRent;
      const next = leaseOf.get(nextOf(home, group) ?? '');
      const out = home.lease
        ? (home.lease.leaves ?? home.lease.to)
        : before && day(lastDay(before));
      return {
        group,
        home,
        building: buildingOf.get(home.id)!,
        askCents: group === 'fill' && ask ? toCents(ask) : home.rentCents,
        free: out ? day(nextLeaseStart(new Date(out))) : null,
        before: before && before.id !== next?.id ? before.id : null,
        applicants: (applicationsOf.get(home.id) ?? [])
          .filter(({ appliedAt }) => appliedAt >= since)
          .filter(({ id }) => !home.leftOver?.people.some((one) => one.id === id))
          .map((row): Applicant => {
            const [report] = row.reports;
            return {
              id: row.id,
              name: row.applicantName,
              group: row.applicationGroupId,
              stage: stageOf(row, providers) as Applicant['stage'],
              screens: canOrderReport(row, connections, now),
              incomeCents: row.monthlyIncome && toCents(row.monthlyIncome),
              ...reportFacts(report?.status === 'complete' ? report.summary : undefined),
              movesIn: row.moveInDate && day(row.moveInDate),
              applied: dayIn(zone, row.appliedAt),
              chosen:
                row.status === 'APPROVED' ? dayIn(zone, row.decidedAt ?? row.appliedAt) : null,
            };
          })
          // Those who can be compared stand beside each other.
          .sort((a, b) => Number(isReady(b)) - Number(isReady(a))),
        invited: (invitationsOf.get(home.id) ?? [])
          .filter(({ createdAt }) => createdAt >= since)
          .map((row): Invited => {
            const attempt = row.attempts.find(({ generation }) => generation === row.generation);
            return {
              id: row.id,
              name: row.draftName ?? row.applicantName,
              asked: row.createdBy === FROM_LISTING,
              state: INVITED[invitationDeliveryState(row, attempt, now).key],
              sent: attempt ? dayIn(zone, attempt.createdAt) : null,
            };
          }),
        paper: next ? paperOf(next) : null,
        listing: listings.get(home.id) ?? null,
        questions: questions.get(home.id) ?? [],
      };
    }),
  };
}

const isReady = ({ stage }: Pick<Applicant, 'stage'>) => stage === 'ready' || stage === 'approved';
