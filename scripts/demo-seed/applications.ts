import { ApplicationStatus, Prisma } from '@prisma/client';
import { unitLabel } from '../../src/lib/properties/format';
import { sandboxReport } from '../../src/lib/providers/mock';
import type { Letter } from '../../src/lib/screening/letter';
import type { NextStep } from './next';
import { company, fakePerson, listedRent, pickInt, prng, properties, type PlannedLease, type PlannedTenant,
  type PlannedUnit } from './plan';

const day = (date: Date, offset: number) => new Date(date.getTime() + offset * 86_400_000);
const organizationId = 'seed-rocket-rental';

export type PlannedApplicationGroup = {
  id: string;
  unitId: string;
  at: Date;
  nextLeaseId?: string;
  open: boolean;
  applicantIds: string[];
  status: ApplicationStatus;
  archivedAt: Date | null;
};

/** The furthest-along application speaks for its household. */
const statusRank: ApplicationStatus[] = ['APPROVED', 'REVIEW', 'SCREENING', 'SUBMITTED', 'DECLINED'];

/** What everybody else who wanted a home was told once it was rented. */
function letterTo(name: string, { propertySlug, number }: Pick<PlannedUnit, 'propertySlug' | 'number'>, at: Date): Letter {
  const property = properties.find(({ slug }) => slug === propertySlug)!;
  return { to: name, from: company, state: 'TX',
    home: unitLabel(property, { number, isImplicit: property.type === 'SINGLE_UNIT' }),
    reasons: ['rented'], other: '', short: { incomeTimes: null, credit: null },
    company: sandboxReport(at).company, score: null };
}

export function planApplications(seed: number, now: Date, units: PlannedUnit[],
  leases: PlannedLease[], tenants: PlannedTenant[], steps = new Map<string, NextStep>()) {
  const random = prng(seed ^ 0x61a47c3d);
  const tenantById = new Map(tenants.map((tenant) => [tenant.id, tenant]));
  const byUnit = new Map<string, PlannedLease[]>();
  for (const lease of leases) byUnit.set(lease.unitId, [...(byUnit.get(lease.unitId) ?? []), lease]);
  const groups: PlannedApplicationGroup[] = [];
  const applications: Prisma.ApplicationCreateManyInput[] = [];
  const consents: Prisma.ScreeningConsentCreateManyInput[] = [];
  const reports: Prisma.ScreeningReportCreateManyInput[] = [];
  let personIndex = 10_000;

  function addGroup({ id: unitId, ...unit }: PlannedUnit, key: string, at: Date, statuses: ApplicationStatus[],
    options: { movesIn: Date; nextLeaseId?: string; open?: boolean; tenant?: PlannedTenant; archived?: boolean }) {
    const id = `demo-group-${key}`;
    // Nobody applies in the future: households for leases starting later applied last week or so,
    // early enough that their consent and decision dates are in the past too.
    const latest = day(now, -8);
    if (at > latest) at = day(latest, -(groups.length % 10));
    const group: PlannedApplicationGroup = { id, unitId, at, nextLeaseId: options.nextLeaseId,
      open: options.open ?? false, applicantIds: [],
      status: statusRank.find((candidate) => statuses.includes(candidate)) ?? 'SUBMITTED',
      archivedAt: options.archived ? day(at, 30) : null };
    for (const [index, status] of statuses.entries()) {
      const person = options.tenant ?? fakePerson(random, ++personIndex);
      const applicationId = `${id}-applicant-${index + 1}`;
      group.applicantIds.push(applicationId);
      const decided = status === 'APPROVED' || status === 'DECLINED';
      applications.push({ id: applicationId, organizationId, unitId,
        applicationGroupId: id, applicantName: person.name, applicantEmail: person.email, status, appliedAt: at,
        createdAt: at, phone: person.phone,
        // From 2.4 to 4.5 times the rent, to the next ten dollars.
        monthlyIncome: Math.round(listedRent(unit) * (24 + (personIndex * 13) % 22) / 100) * 10,
        moveInDate: day(options.movesIn, options.open ? personIndex % 4 * 5 : 0),
        ...(decided ? { decidedAt: day(at, 7), decidedBy: 'Jordan Mills',
          ...(status === 'APPROVED' ? { decisionReason: 'Demo household selected for next lease' }
            : { decisionReason: 'rented', declineLetter: letterTo(person.name, unit, at) }) } : {}) });
      // The app takes a consent of a connected provider or of its sandbox, 'mock'.
      if (status !== 'SUBMITTED') consents.push({ id: `demo-consent-${applicationId}`,
        organizationId, applicationId, provider: 'mock', consentedAt: day(at, 1),
        consentVersion: 'demo-1' });
      const reportStatus = options.archived ? 'archived' : status === 'SUBMITTED' ? 'invited'
        : status === 'SCREENING' ? 'pending' : 'complete';
      reports.push({ id: `demo-report-${applicationId}`, organizationId, applicationId,
        provider: 'mock', providerReference: `demo-screening:${applicationId}`,
        status: reportStatus,
        summary: reportStatus === 'invited' || reportStatus === 'pending' ? Prisma.JsonNull
          : { creditScore: 640 + personIndex % 120, background: 'clear', eviction: 'clear',
            ...sandboxReport(day(at, 5)) },
        completedAt: reportStatus === 'invited' || reportStatus === 'pending' ? null : day(at, 5),
        createdAt: at });
    }
    groups.push(group);
  }

  for (const unit of units) {
    const terms = (byUnit.get(unit.id) ?? []).sort((a, b) => a.startDate.getTime() - b.startDate.getTime());
    for (const lease of terms) {
      if (lease.renewal) continue;
      const at = day(lease.startDate, -21);
      const tenant = tenantById.get(lease.tenantId);
      if (!tenant) throw new Error(`Missing tenant for ${lease.id}`);
      // A selected household mirrors the next lease's complete tenant membership (one in this portfolio).
      addGroup(unit, `${lease.id}-approved`, at, ['APPROVED'], { nextLeaseId: lease.id, tenant, movesIn: lease.startDate });
      const older = lease.startDate < day(now, -730);
      // While the home still waits for its new tenants, so do the others for an answer.
      const otherStatus: ApplicationStatus = lease.startDate <= now || lease.cycle % 3 === 0 ? 'DECLINED'
        : lease.cycle % 3 === 1 ? 'REVIEW' : 'SCREENING';
      addGroup(unit, `${lease.id}-other`, day(at, -3),
        Array.from({ length: pickInt(random, 1, 3) }, () => otherStatus),
        { nextLeaseId: lease.id, archived: older, movesIn: lease.startDate });
    }
    const active = terms.find((lease) => lease.startDate <= now && day(lease.endDate, 1) > now);
    const soon = active && active.endDate <= day(now, 90);
    if (!active || soon) {
      const at = active ? day(active.endDate, -30) : day(now, -pickInt(random, 1, 20));
      const key = active ? `${active.id}-upcoming` : `${unit.id}-vacant`;
      const count = pickInt(random, 1, 3);
      const open = { open: true, movesIn: active ? day(active.endDate, 1) : day(now, 7) };
      const step = steps.get(unit.id);
      if (step === 'applied') {
        // Three of them to choose from, one still being checked.
        for (const [index, status] of (['REVIEW', 'REVIEW', 'SCREENING'] as const).entries())
          addGroup(unit, index ? `${key}-${index + 1}` : key, day(at, index), [status], open);
      } else if (step === 'chosen') {
        addGroup(unit, key, at, ['REVIEW'], open);
        addGroup(unit, `${key}-chosen`, at, ['APPROVED'], open);
      } else if (step !== 'listed') {
        addGroup(unit, key, at, Array.from({ length: count }, (_, index) =>
          index % 2 === 0 ? 'SUBMITTED' : 'SCREENING'), open);
      }
    }
  }
  return { groups, applications, consents, reports };
}
