import { isDeepStrictEqual } from 'node:util';
import type { Prisma } from '@prisma/client';
import { dateInput, renewedLeaseId } from '@/lib/leases/core';
import { coerceDraft, homeFields, settle } from './draft-model';
import { namesInOrder } from './format';
import { contextFromDraft, createTermsSnapshot } from './templates';
import type { WizardDraft } from './types';
import { endOptionDates, validateReview } from './validation';

/**
 * A lease keeps its numbers in columns, its people and home in their own records, and its wording
 * in the draft it was written with. These keep the three saying the same thing.
 */

type Tx = Prisma.TransactionClient;
type Money = { toString(): string };

export const leaseRecords = {
  draft: true,
  unit: { include: { property: true } },
  tenants: {
    include: { tenant: { select: { id: true, name: true } } },
    orderBy: { tenantId: 'asc' },
  },
} satisfies Prisma.LeaseInclude;
export type LeaseRecords = Prisma.LeaseGetPayload<{ include: typeof leaseRecords }>;

const record = (raw: unknown): Record<string, unknown> =>
  raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};

type Stored = { draft?: { data: unknown } | null; termsSnapshot?: unknown };

/** The draft a lease was written with, if it was written here. */
export const storedDraft = (lease: Stored): unknown =>
  record(lease.draft?.data).draft ?? record(lease.termsSnapshot).wizard ?? null;

/** Written as one document, so its wording can be worked out again at any time. */
export const isOneDocument = (lease: Stored): boolean => record(storedDraft(lease)).flow === 2;

/** A lease with no end. Its end date is only how far its rent is charged. */
export const isMonthToMonth = (lease: Stored): boolean =>
  isOneDocument(lease) && record(storedDraft(lease)).endOption === 'month-to-month';

/** Whether the lease goes on after its end date: it has no end, or says it turns month to month. */
export const continuesAfterEnd = (lease: Stored): boolean => {
  const { options } = record(storedDraft(lease));
  return (
    isMonthToMonth(lease) ||
    (isOneDocument(lease) && Array.isArray(options) && options.includes('auto-renew'))
  );
};

/** The home and the tenants as their records have them now. */
export function recordFields(draft: WizardDraft, lease: Pick<LeaseRecords, 'unit' | 'tenants'>) {
  const ids = lease.tenants.map((entry) => entry.tenantId);
  const tenantIds = [
    ...draft.tenantIds.filter((entry) => ids.includes(entry)),
    ...ids.filter((entry) => !draft.tenantIds.includes(entry)),
  ];
  const primaryTenantId =
    lease.tenants.find((entry) => entry.isPrimary)?.tenantId ?? tenantIds[0] ?? '';
  return {
    ...homeFields(lease.unit),
    tenantIds,
    primaryTenantId,
    tenantNames: namesInOrder(
      lease.tenants.map((entry) => entry.tenant),
      tenantIds,
      primaryTenantId,
    ),
  };
}

type Columns = Pick<
  LeaseRecords,
  | 'startDate'
  | 'endDate'
  | 'monthlyRent'
  | 'deposit'
  | 'lateFee'
  | 'graceDays'
  | 'rentDueDay'
  | 'prorateFirstMonth'
  | 'moveInFee'
  | 'petDeposit'
  | 'occupants'
>;

/** The draft with the lease's own dates and amounts, however they were typed. */
export function withColumns(draft: WizardDraft, lease: Columns): WizardDraft {
  const amount = (stored: Money) => Number(stored.toString()).toFixed(2).replace(/\.00$/, '');
  const charged = (stored: Money) => Number(stored.toString()) > 0;
  const startDate = dateInput(lease.startDate);
  const endDate = dateInput(lease.endDate);
  const monthly = draft.endOption === 'month-to-month';
  const fullYear = endOptionDates(startDate).fullYear === endDate;
  const next = settle({
    ...draft,
    startDate,
    endOption: monthly ? draft.endOption : fullYear ? 'full-year' : 'custom',
    customEndDate: monthly || fullYear ? '' : endDate,
    monthlyRent: amount(lease.monthlyRent),
    deposit: amount(lease.deposit),
    lateFeeEnabled: charged(lease.lateFee),
    lateFee: charged(lease.lateFee) ? amount(lease.lateFee) : draft.lateFee,
    graceDays: lease.graceDays,
    rentDueDay: lease.rentDueDay,
    prorateFirstMonth: lease.prorateFirstMonth,
    moveInFeeEnabled: charged(lease.moveInFee),
    moveInFee: charged(lease.moveInFee) ? amount(lease.moveInFee) : draft.moveInFee,
    petDepositEnabled: charged(lease.petDeposit),
    petDeposit: charged(lease.petDeposit) ? amount(lease.petDeposit) : draft.petDeposit,
    options:
      charged(lease.petDeposit) && !draft.options.includes('pets-allowed')
        ? [...draft.options, 'pets-allowed']
        : draft.options,
    occupants: lease.occupants ?? '',
  });
  // A month-to-month lease has no end date to state; its column only says how far rent is billed.
  return { ...next, endDate };
}

/** What a lease stores of its template and wording. */
export const storedTerms = (draft: WizardDraft) =>
  draft.template
    ? createTermsSnapshot(draft.template, contextFromDraft(draft), draft.termOverrides)
    : null;

/** Plain JSON, the way it comes back from the database. */
export const asJson = (value: unknown) =>
  JSON.parse(JSON.stringify(value)) as Prisma.InputJsonObject;

/** A template can be deleted while a draft still holds its wording. */
export async function templateColumns(tx: Tx, organizationId: string, draft: WizardDraft) {
  const { template } = draft;
  const kept =
    template &&
    (await tx.leaseTemplate.findFirst({
      where: { id: template.id, organizationId },
      select: { id: true },
    }));
  return { templateId: kept ? kept.id : null, templateVersion: kept ? template.version : null };
}

/**
 * Works a lease's wording out again from its current numbers, tenants and home, and stores it only
 * when something reads differently. Leases with no wording of their own are left alone.
 */
export async function refreshLeaseTerms(
  tx: Tx,
  organizationId: string,
  leaseId: string,
): Promise<WizardDraft | null> {
  const lease = await tx.lease.findFirst({
    where: { id: leaseId, organizationId },
    include: leaseRecords,
  });
  const raw = lease && storedDraft(lease);
  if (!raw) return null;
  const renewId = renewedLeaseId(lease);
  const saved = coerceDraft(raw);
  // Leases from before templates have only fixed text, which names no amounts.
  if (!saved.template && !isOneDocument(lease)) return null;
  const draft = withColumns({ ...saved, ...recordFields(saved, lease) }, lease);

  const data = asJson({ draft, renewId });
  if (lease.draft && !isDeepStrictEqual(data, lease.draft.data))
    await tx.leaseDraft.update({ where: { leaseId }, data: { data } });
  const termsSnapshot = asJson({
    ...storedTerms(draft),
    ...(lease.draft ? {} : { wizard: draft, renewsLeaseId: renewId }),
  });
  const template = await templateColumns(tx, organizationId, draft);
  if (
    !isDeepStrictEqual(termsSnapshot, lease.termsSnapshot) ||
    template.templateId !== lease.templateId ||
    template.templateVersion !== lease.templateVersion
  )
    await tx.lease.update({ where: { id: leaseId }, data: { termsSnapshot, ...template } });
  return draft;
}

/**
 * Stores the wording of a draft that is about to start and says what is still unfinished in it.
 * Null when it is ready, or when it was made without any wording.
 */
export async function finishTerms(
  tx: Tx,
  organizationId: string,
  leaseId: string,
): Promise<string | null> {
  const lease = await tx.lease.findFirst({
    where: { id: leaseId, organizationId },
    include: { draft: true },
  });
  // Once it has been sent, what was sent is the agreement.
  if (!lease || (lease.eSignStatus && lease.eSignStatus !== 'NOT_SENT')) return null;
  const draft = await refreshLeaseTerms(tx, organizationId, leaseId);
  if (!draft) return null;
  const [problem] = Object.values(
    validateReview(draft, { isRenewal: Boolean(renewedLeaseId(lease)) }),
  );
  return problem ?? null;
}
