import { isDeepStrictEqual } from 'node:util';
import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { recordLeaseEvents } from '@/lib/leases/events';
import { LeaseServiceError, takeOver } from '@/lib/leases/service';
import { keepSettings } from '@/lib/leases/settings';
import { parseLeaseDate, parseMoney, renewedLeaseId } from '@/lib/leases/core';
import { ensureLeaseSetupCharges } from '@/lib/ledger/lease-setup';
import { extrasColumn } from '@/lib/ledger/store';
import { clampStep, coerceDraft, homeFields, savedSteps, settle } from './draft-model';
import { namesInOrder } from './format';
import {
  asJson,
  leaseRecords,
  recordFields,
  refreshLeaseTerms,
  storedDraft,
  withColumns,
} from './lease-terms';
import { newLeaseDraft } from './start';
import { STEP, type WizardDraft, type WizardErrors } from './types';
import {
  endOptionDates,
  hasOverlap,
  parseWizardTerms,
  termOf,
  validateReview,
} from './validation';

export { coerceDraft };

type Tx = Prisma.TransactionClient;
type Money = { toString(): string };

export type DraftSnapshot = {
  leaseId: string;
  unitId: string;
  renewId: string | null;
  step: number;
  furthestStep: number;
  draft: WizardDraft;
  /** When it was last saved. A save from an older copy is refused. */
  savedAt: string;
  /** Sent for signature before, so it can be closed but not deleted. */
  sent: boolean;
};

/** What the landlord already holds from the lease being renewed. */
const heldFields = (source: { deposit: Money; petDeposit: Money } | null) => ({
  heldDeposit: source ? source.deposit.toString() : '',
  heldPetDeposit: source ? source.petDeposit.toString() : '',
});

/** The builder's state for a DRAFT lease, or null when the lease is not an open draft. */
export async function loadLeaseDraft(
  organizationId: string,
  leaseId: string,
  client: PrismaClient = db,
): Promise<DraftSnapshot | null> {
  const lease = await client.lease.findFirst({
    where: { id: leaseId, organizationId, status: 'DRAFT' },
    include: { ...leaseRecords, _count: { select: { agreements: true } } },
  });
  if (!lease) return null;
  const raw = storedDraft(lease);
  const renewId = renewedLeaseId(lease);
  const source = renewId
    ? await client.lease.findFirst({
        where: { id: renewId, organizationId },
        select: { deposit: true, petDeposit: true },
      })
    : null;
  let draft: WizardDraft;
  if (raw) draft = coerceDraft(raw);
  else {
    // Made without the builder: it has dates and amounts, and the rest starts like a new lease.
    const usual = await newLeaseDraft(organizationId, { unitId: lease.unitId }, client);
    const start = lease.startDate.toISOString().slice(0, 10);
    const { monthToMonth } = endOptionDates(start, lease.rentDueDay);
    const monthly = lease.endDate.toISOString().slice(0, 10) === monthToMonth;
    draft = withColumns(usual, { ...lease, term: monthly ? 'MONTHLY' : 'FIXED_THEN_MONTHLY' });
  }
  return {
    leaseId: lease.id,
    unitId: lease.unitId,
    renewId,
    ...(lease.draft ? savedSteps(raw, lease.draft) : { step: 0, furthestStep: 0 }),
    draft: { ...draft, ...recordFields(draft, lease), ...heldFields(source) },
    savedAt: (lease.draft?.updatedAt ?? lease.updatedAt).toISOString(),
    sent: lease._count.agreements > 0,
  };
}

/** The newest open draft for a unit (or for a renewal), so a manager who comes back resumes it. */
export async function findOpenDraft(
  organizationId: string,
  where: { unitId?: string; renewId?: string },
  client: PrismaClient = db,
): Promise<string | null> {
  if (!where.unitId && !where.renewId) return null;
  let unitId = where.unitId;
  if (where.renewId) {
    const source = await client.lease.findFirst({
      where: { id: where.renewId, organizationId },
      select: { unitId: true },
    });
    if (!source) return null;
    unitId = source.unitId;
  }
  const drafts = await client.lease.findMany({
    where: { organizationId, unitId, status: 'DRAFT', draft: { isNot: null } },
    include: { draft: true },
    orderBy: { createdAt: 'desc' },
    take: 10,
  });
  return drafts.find((lease) => renewedLeaseId(lease) === (where.renewId ?? null))?.id ?? null;
}

async function lockUnit(tx: Tx, organizationId: string, unitId: string) {
  const { count } = await tx.unit.updateMany({
    where: { id: unitId, organizationId, status: { not: 'ARCHIVED' } },
    data: { updatedAt: new Date() },
  });
  if (!count) throw new LeaseServiceError('Unit not found or archived.', 'unitId');
}

const gone = () => new LeaseServiceError('This draft is no longer open.');
const stale = Symbol('stale');

/** Lease columns follow the draft wherever the draft holds a valid value. */
function draftColumns(draft: WizardDraft) {
  const startDate = parseLeaseDate(draft.startDate);
  const endDate = parseLeaseDate(draft.endDate);
  const dates = startDate && endDate && endDate >= startDate ? { startDate, endDate } : null;
  const monthlyRent = parseMoney(draft.monthlyRent);
  const deposit = parseMoney(draft.deposit);
  const lateFee = draft.lateFeeEnabled ? parseMoney(draft.lateFee || '0') : '0.00';
  const within = (value: number, from: number, to: number) =>
    Number.isInteger(value) && value >= from && value <= to;
  return {
    dates,
    terms: {
      term: termOf(draft),
      ...(monthlyRent ? { monthlyRent } : {}),
      ...(deposit ? { deposit } : {}),
      ...(lateFee ? { lateFee } : {}),
      ...(within(draft.graceDays, 0, 31) ? { graceDays: draft.graceDays } : {}),
      ...(within(draft.rentDueDay, 1, 28) ? { rentDueDay: draft.rentDueDay } : {}),
      ...extrasColumn(draft.extras),
      prorateFirstMonth: draft.prorateFirstMonth,
      prorateLastMonth: draft.prorateLastMonth,
      moveInFee: draft.moveInFeeEnabled ? (parseMoney(draft.moveInFee) ?? '0.00') : '0.00',
      petDeposit: draft.petDepositEnabled ? (parseMoney(draft.petDeposit) ?? '0.00') : '0.00',
      occupants: draft.occupants.trim() || null,
    },
  };
}

export type SaveDraftInput = {
  leaseId?: string;
  renewId?: string;
  /** Where to pick up next time. */
  step: number;
  furthestStep?: number;
  draft: WizardDraft;
  /** The `savedAt` this copy came from; leave it out to save regardless. */
  basedOn?: string;
};

type Written = { leaseId: string; renewId: string | null; draft: WizardDraft; missing: boolean };

/** Stores a draft exactly as far as it goes. The lease row needs a home and valid dates to exist. */
async function writeDraft(
  tx: Tx,
  organizationId: string,
  input: SaveDraftInput,
): Promise<Written | { errors: WizardErrors } | typeof stale> {
  const existing = input.leaseId
    ? await tx.lease.findFirst({
        where: { id: input.leaseId, organizationId, status: 'DRAFT' },
        include: { ...leaseRecords, tenants: true },
      })
    : null;
  if (input.leaseId && !existing) throw gone();
  if (existing?.draft && input.basedOn && existing.draft.updatedAt.toISOString() !== input.basedOn)
    return stale;

  const renewId = existing ? renewedLeaseId(existing) : (input.renewId ?? null);
  const source = renewId
    ? await tx.lease.findFirst({ where: { id: renewId, organizationId } })
    : null;
  if (renewId && !existing && source?.status !== 'ACTIVE')
    throw new LeaseServiceError('Only an active lease can be renewed.');
  const unitId = existing?.unitId ?? source?.unitId ?? input.draft.unitId;
  if (!unitId) return { errors: { unitId: 'Select a unit for this lease.' } };
  const unit =
    existing?.unit ??
    (await tx.unit.findFirst({
      where: { id: unitId, organizationId },
      include: { property: true },
    }));
  if (!unit) throw new LeaseServiceError('Unit not found or archived.', 'unitId');

  const wanted = [...new Set(input.draft.tenantIds)];
  const known = wanted.length
    ? await tx.tenant.findMany({
        where: { id: { in: wanted }, organizationId },
        select: { id: true, name: true },
      })
    : [];
  const tenantIds = wanted.filter((id) => known.some((tenant) => tenant.id === id));
  const primaryTenantId = tenantIds.includes(input.draft.primaryTenantId)
    ? input.draft.primaryTenantId
    : (tenantIds[0] ?? '');
  const draft = settle({
    ...input.draft,
    ...homeFields(unit),
    ...heldFields(source),
    tenantIds,
    primaryTenantId,
    tenantNames: namesInOrder(known, tenantIds, primaryTenantId),
  });

  const { dates, terms } = draftColumns(draft);
  let leaseId = existing?.id ?? '';
  if (existing) {
    // A draft deleted, sent or activated meanwhile is not rewritten.
    const { count } = await tx.lease.updateMany({
      where: { id: leaseId, organizationId, status: 'DRAFT' },
      data: { ...dates, ...terms },
    });
    if (!count) throw gone();
  } else {
    if (!dates)
      return {
        errors: parseLeaseDate(draft.startDate)
          ? { endDate: 'Enter a valid end date on or after the start date.' }
          : { startDate: 'Enter a valid start date.' },
      };
    await lockUnit(tx, organizationId, unitId);
    const created = await tx.lease.create({
      data: {
        monthlyRent: '0.00',
        deposit: '0.00',
        ...dates,
        ...terms,
        organizationId,
        unitId,
        status: 'DRAFT',
      },
      select: { id: true },
    });
    leaseId = created.id;
    await recordLeaseEvents(tx, organizationId, leaseId, [
      { kind: 'CREATED', message: renewId ? 'Saved as a renewal draft' : 'Saved as draft' },
    ]);
  }

  const people = tenantIds.map((tenantId) => ({
    tenantId,
    isPrimary: tenantId === primaryTenantId,
  }));
  const byId = (a: { tenantId: string }, b: { tenantId: string }) =>
    a.tenantId < b.tenantId ? -1 : 1;
  const before = (existing?.tenants ?? []).map(({ tenantId, isPrimary }) => ({
    tenantId,
    isPrimary,
  }));
  if (!isDeepStrictEqual([...people].sort(byId), before.sort(byId))) {
    await tx.leaseTenant.deleteMany({ where: { leaseId, organizationId } });
    if (people.length)
      await tx.leaseTenant.createMany({
        data: people.map((entry) => ({ ...entry, organizationId, leaseId })),
      });
  }

  const step = clampStep(input.step);
  const reached = existing?.draft
    ? savedSteps(storedDraft(existing), existing.draft).furthestStep
    : 0;
  const furthestStep = Math.max(reached, step, clampStep(input.furthestStep ?? 0));
  const data = asJson({ draft, renewId });
  await tx.leaseDraft.upsert({
    where: { leaseId },
    create: { leaseId, organizationId, step, furthestStep, data },
    update: { step, furthestStep, data },
  });
  return { leaseId, renewId, draft, missing: tenantIds.length !== wanted.length };
}

/**
 * A lease that is still being written goes to another home, with everything that was entered. `fields`
 * is what it says about that one (`forHome`). With `rent`, it asks for that amount there, and for the
 * same deposit where that was a month's rent.
 */
export async function moveDraft(
  tx: Tx,
  organizationId: string,
  leaseId: string,
  unitId: string,
  fields: Partial<WizardDraft>,
  rent: Money | null = null,
): Promise<void> {
  const lease = await tx.lease.findFirst({
    where: { id: leaseId, organizationId, status: 'DRAFT' },
    include: { draft: true },
  });
  if (!lease) throw gone();
  const raw = storedDraft(lease);
  const draft = raw ? coerceDraft(raw) : null;
  const before = draft ?? {
    monthlyRent: lease.monthlyRent.toString(),
    deposit: lease.deposit.toString(),
  };
  const isMonth = parseMoney(before.deposit) === parseMoney(before.monthlyRent);
  const amount = rent?.toString();
  const amounts = amount ? { monthlyRent: amount, ...(isMonth && { deposit: amount }) } : {};
  await tx.lease.update({ where: { id: leaseId }, data: { unitId, ...(!draft && amounts) } });
  if (!draft) return;
  const { step } = lease.draft ? savedSteps(raw, lease.draft) : { step: 0 };
  const moved = { ...draft, ...fields, ...amounts };
  await writeDraft(tx, organizationId, { leaseId, step, draft: moved });
}

export type SaveDraftResult =
  | { ok: true; leaseId: string; savedAt: string }
  | { ok: false; errors: WizardErrors }
  | { ok: false; theirs: DraftSnapshot };

/**
 * Saves a lease being written. The lease row is created the first time and every save keeps its
 * columns in step with the draft, so leaving and coming back resumes with everything entered.
 */
export async function saveLeaseDraft(
  organizationId: string,
  input: SaveDraftInput,
  client: PrismaClient = db,
): Promise<SaveDraftResult> {
  const saved = await client.$transaction(async (tx) => {
    const written = await writeDraft(tx, organizationId, input);
    if (written === stale || 'errors' in written) return written;
    const { updatedAt } = await tx.leaseDraft.findUniqueOrThrow({
      where: { leaseId: written.leaseId },
      select: { updatedAt: true },
    });
    return { leaseId: written.leaseId, savedAt: updatedAt.toISOString() };
  });
  if (saved === stale) {
    const theirs = await loadLeaseDraft(organizationId, input.leaseId!, client);
    if (!theirs) throw gone();
    return { ok: false, theirs };
  }
  return 'errors' in saved ? { ok: false, errors: saved.errors } : { ok: true, ...saved };
}

export type ActivateResult = { ok: true; id: string } | { ok: false; errors: WizardErrors };

/**
 * Turns a draft into an active lease: checks everything in it, that the unit is free, stores the
 * agreement's wording, adds the move-in charges to the ledger (once) and marks the unit occupied.
 */
export async function activateDraftLease(
  organizationId: string,
  leaseId: string,
  rawDraft: WizardDraft,
  client: PrismaClient = db,
): Promise<ActivateResult> {
  return client.$transaction(async (tx) => {
    const written = await writeDraft(tx, organizationId, {
      leaseId,
      step: STEP.review,
      draft: rawDraft,
    });
    if (written === stale) throw gone();
    if ('errors' in written) return { ok: false, errors: written.errors };
    const { draft, renewId, missing } = written;
    const source = renewId
      ? await tx.lease.findFirst({ where: { id: renewId, organizationId, status: 'ACTIVE' } })
      : null;
    if (renewId && !source) throw new LeaseServiceError('Only an active lease can be renewed.');
    const errors = validateReview(draft, {
      isRenewal: Boolean(renewId),
      renewalSourceEnd: source?.endDate ?? null,
    });
    if (missing) errors.tenantIds = 'Tenant not found.';
    if (Object.keys(errors).length) return { ok: false, errors };
    const terms = parseWizardTerms(draft);
    if (!terms) return { ok: false, errors: { startDate: 'Please fix the highlighted fields.' } };

    await lockUnit(tx, organizationId, draft.unitId);
    const active = await tx.lease.findMany({
      where: { organizationId, unitId: draft.unitId, status: 'ACTIVE' },
      select: { startDate: true, endDate: true },
    });
    if (hasOverlap(terms, active))
      throw new LeaseServiceError(
        'This unit already has an active lease during those dates.',
        'startDate',
      );
    const { count } = await tx.lease.updateMany({
      where: { id: leaseId, organizationId, status: 'DRAFT' },
      data: { ...terms, status: 'ACTIVE' },
    });
    if (!count) throw gone();
    await refreshLeaseTerms(tx, organizationId, leaseId);
    if (!source)
      await tx.unit.updateMany({
        where: { id: draft.unitId, organizationId },
        data: { status: 'OCCUPIED' },
      });
    await takeOver(tx, organizationId, {
      id: leaseId,
      unitId: draft.unitId,
      startDate: terms.startDate,
    });
    await keepSettings(tx, organizationId, leaseId);
    await ensureLeaseSetupCharges(tx, organizationId, leaseId);
    if (source) {
      await recordLeaseEvents(tx, organizationId, leaseId, [
        { kind: 'RENEWED' },
      ]);
      await recordLeaseEvents(tx, organizationId, source.id, [
        { kind: 'RENEWED' },
      ]);
    } else {
      await recordLeaseEvents(tx, organizationId, leaseId, [
        { kind: 'CREATED', message: 'Lease started' },
      ]);
    }
    return { ok: true, id: leaseId };
  });
}
