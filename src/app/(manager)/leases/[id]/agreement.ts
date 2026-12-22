import type { SheetSigner } from '@/components/lease-document/Sheet';
import { db } from '@/lib/db/client';
import { agreementDocument, type AgreementDocument } from '@/lib/esign/agreement-document';
import { sentCopyIsCurrent } from '@/lib/esign/service';
import { agreementOf, type Agreement } from '@/lib/lease-create/agreement';
import { fieldsFromTerms } from '@/lib/lease-create/draft-model';
import {
  continuesAfterEnd,
  isMonthToMonth,
  isOneDocument,
  storedDraft,
} from '@/lib/lease-create/lease-terms';
import type { WizardDraft } from '@/lib/lease-create/types';
import { renewedLeaseId } from '@/lib/leases/core';
import type { LeaseDetail } from '@/lib/leases/queries';
import type { SignatureSummary } from './lease-view';

/** The lease as it was last sent. One the lease no longer matches is marked as replaced. */
export async function latestSentCopy(organizationId: string, leaseId: string) {
  const sent = await db.leaseAgreement.findFirst({
    where: { organizationId, leaseId },
    orderBy: { version: 'desc' },
    include: { parties: { orderBy: { id: 'asc' } }, files: true },
  });
  if (!sent) return null;
  const document = agreementDocument(sent.snapshot);
  const replaced =
    !sent.supersededAt && !sent.signedAt && !(await sentCopyIsCurrent(organizationId, leaseId));
  return {
    ...sent,
    ...(replaced ? { supersededAt: new Date() } : {}),
    document,
    landlord: document.landlord,
  };
}
export type SentCopy = NonNullable<Awaited<ReturnType<typeof latestSentCopy>>>;

/** What a lease keeps of the way it was written. */
export type LeaseWriting = {
  /** Written in the builder as one document, so it can be opened there again. */
  written: boolean;
  monthToMonth: boolean;
  /** Runs on month to month once its term is over. */
  continues: boolean;
  /** The lease it renews. */
  renewId: string | null;
  /** The template it was written from. Without an id, that template is gone. */
  template: { id: string | null; name: string } | null;
  raw: unknown;
};

const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};

export async function leaseWriting(lease: LeaseDetail): Promise<LeaseWriting> {
  const [draft, template] = await Promise.all([
    db.leaseDraft.findUnique({ where: { leaseId: lease.id }, select: { data: true } }),
    lease.templateId
      ? db.leaseTemplate.findFirst({
          where: { id: lease.templateId, organizationId: lease.organizationId },
          select: { id: true, name: true },
        })
      : null,
  ]);
  const stored = { draft, termsSnapshot: lease.termsSnapshot };
  const raw = storedDraft(stored);
  const name = record(record(lease.termsSnapshot).template).name;
  return {
    raw,
    written: isOneDocument(stored),
    monthToMonth: isMonthToMonth(stored),
    continues: continuesAfterEnd(stored),
    renewId: renewedLeaseId(stored),
    template: template ?? (typeof name === 'string' && name ? { id: null, name } : null),
  };
}

/** What a lease says: the copy that was sent, else its own records, else the draft as it stands. */
export type LeasePaper =
  | { kind: 'sent' | 'stored'; document: AgreementDocument }
  | { kind: 'draft'; draft: WizardDraft; agreement: Agreement };

/** Null when the lease has no wording to show. */
export function leasePaper(
  lease: LeaseDetail,
  sent: SentCopy | null,
  { raw }: LeaseWriting,
  draft: WizardDraft | null,
): LeasePaper | null {
  if (draft) {
    const agreement = agreementOf(draft);
    return agreement && { kind: 'draft', draft, agreement };
  }
  if (sent && !sent.supersededAt) return { kind: 'sent', document: sent.document };
  const document = agreementDocument({
    // The address says which home it is; a property's name for itself does not belong here.
    property: { ...lease.unit.property, name: '' },
    unit: lease.unit.isImplicit ? null : lease.unit,
    lessor: { name: fieldsFromTerms(lease.termsSnapshot).lessorName },
    startDate: lease.startDate.toISOString(),
    endDate: lease.endDate.toISOString(),
    graceDays: lease.graceDays,
    rentDueDay: lease.rentDueDay,
    prorateFirstMonth: lease.prorateFirstMonth || undefined,
    occupants: lease.occupants,
    monthlyRent: String(lease.monthlyRent),
    deposit: String(lease.deposit),
    lateFee: String(lease.lateFee),
    moveInFee: String(lease.moveInFee),
    petDeposit: String(lease.petDeposit),
    termsSnapshot: lease.termsSnapshot,
    wizard: raw,
    parties: lease.tenants.map(({ tenant }) => ({ role: 'TENANT', expectedName: tenant.name })),
    addendums: lease.documents
      .filter(({ kind }) => kind === 'ADDENDUM')
      .map(({ id, name, mimeType }) => ({ documentId: id, name, mimeType })),
  });
  return document.terms.length ? { kind: 'stored', document } : null;
}

/** Where each person signs. A lease signed with no record of its signers has nothing to print. */
export function paperSigners(
  paper: LeasePaper | null,
  signature: SignatureSummary,
  people: LeaseDetail['tenants'],
): SheetSigner[] {
  if (!paper || signature.kind === 'RECORDED') return [];
  if (paper.kind === 'sent') return signature.signers;
  const landlord = paper.kind === 'draft' ? paper.draft.lessorName : paper.document.landlord;
  return [
    ...people.map(({ tenant }) => ({ role: 'Tenant', name: tenant.name })),
    { role: 'Landlord', name: landlord.trim() || 'Landlord' },
  ];
}
