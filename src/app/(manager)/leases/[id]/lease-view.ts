import type { SignerRow } from '@/components/lease-signing/Signers';
import type { BadgeTone } from '@/components/ui/Badge';
import { signingAs } from '@/lib/esign/signers';
import {
  hasStarted,
  joinedLater,
  neverStarted,
  spanOf,
  type ClosedLease,
  type LeaseTermName,
} from '@/lib/leases/current';
import type { MailStatus } from '@/lib/mail/status';
import { todayIn } from '@/lib/reader-day';
import type { FileEntry } from '@/lib/storage/acts';
import type { LeasePerson } from './LeasePeople';

const DAY = 86_400_000;

/** Whole UTC days from `now` until `end` (negative once the end has passed). */
export function daysUntil(end: Date, now: Date): number {
  const utc = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  return Math.round((utc(end) - utc(now)) / DAY);
}

/**
 * The day to count from what is left of a lease: the reader's own. Once the next lease has taken
 * over, this one is over for everybody.
 */
export const countedFrom = (
  now: Date,
  zone: string | undefined,
  next?: { startDate: Date } | null,
): Date => (next && hasStarted(next, now) ? now : new Date(todayIn(zone, now)));

const STATUS_TEXT: Record<string, string> = {
  ACTIVE: 'Active',
  DRAFT: 'Draft',
  ENDED: 'Ended',
  TERMINATED: 'Terminated',
};

/** Header status pill: an active lease ending within 60 days reads "Active · ends in N days". */
export function leaseStatusBadge(
  lease: { status: string; endDate: Date; term: LeaseTermName },
  now: Date,
  /** The lease that takes over this home: this one no longer needs renewing. */
  next?: { startDate: Date } | null,
  /** From `countedFrom`. */
  today = now,
): { tone: BadgeTone; label: string } {
  const label = STATUS_TEXT[lease.status] ?? lease.status;
  if (lease.status === 'ACTIVE') {
    if (next && hasStarted(next, now)) return { tone: 'neutral', label: STATUS_TEXT.ENDED };
    const days = daysUntil(lease.endDate, today);
    if (days >= 0 && days < 60 && lease.term !== 'MONTHLY' && !next)
      return {
        tone: 'warning',
        label:
          days === 0
            ? 'Active · ends today'
            : `Active · ends in ${days} day${days === 1 ? '' : 's'}`,
      };
    return { tone: 'success', label };
  }
  return { tone: 'neutral', label };
}

export type AgreementState = {
  signedAt: Date | null;
  /** Nobody can sign it any more: the lease has changed, or it was taken back. */
  supersededAt: Date | null;
  changed?: boolean;
  archiveStatus: string;
  parties: {
    id: string;
    role: string;
    userId?: string;
    expectedName: string;
    fullName: string | null;
    signedAt: Date | null;
  }[];
  files: { slot: string; documentId: string }[];
  /** The landlord as the lease names them. */
  landlord?: string;
};

export type SignatureSummary = {
  kind:
    | 'NOT_SENT'
    /** Waiting for signatures. */
    | 'OPEN'
    | 'DECLINED'
    /** Everyone signed; the PDF is on its way, could not be made, or is stored. */
    | 'PDF_PENDING'
    | 'PDF_FAILED'
    | 'SIGNED'
    /** Marked signed with no record of who signed, so a stored file is all there is to go by. */
    | 'RECORDED'
    /** Signed on paper or in another app. A copy can be kept with it, and nothing is missing without. */
    | 'ELSEWHERE';
  /** It was sent before, and the lease has changed since. */
  changed: boolean;
  badge: { tone: BadgeTone; label: string };
  /** When every party signed (or the lease was marked signed), if known. */
  signedOn: Date | null;
  /** Stored signed PDF, when there is one. */
  signedFileId: string | null;
  signers: SignerRow[];
};

const SIGNED_BADGE = { tone: 'success', label: 'Signed' } as const;
const AWAITING_BADGE = { tone: 'info', label: 'Awaiting signatures' } as const;
const UNSIGNED_BADGE = { tone: 'neutral', label: 'Not signed' } as const;

/** Where a lease's signatures stand, from what is stored about it and its latest sent copy. */
export function signatureSummary(input: {
  eSignStatus: string;
  signedAt: Date | null;
  agreement: AgreementState | null;
  /** A stored lease document of kind LEASE (an uploaded or seeded signed agreement). */
  leaseFileId: string | null;
  /** The lease is over, so whoever has not signed no longer will. */
  over?: boolean;
  /** Whoever is looking at this, who may sign for the landlord. */
  viewerId?: string;
  /** The last email to each party, by the party's id. */
  mails?: Record<string, MailStatus>;
}): SignatureSummary {
  // Signed on paper, whatever was sent before that.
  const agreement = input.eSignStatus === 'SIGNED_ELSEWHERE' ? null : input.agreement;
  const awaiting = input.over ? UNSIGNED_BADGE : AWAITING_BADGE;
  // Whoever signed or was asked to sign a copy that no longer holds has to be asked again.
  const eSignStatus = agreement?.supersededAt ? 'NOT_SENT' : input.eSignStatus;
  const none = {
    changed: Boolean(agreement?.supersededAt && agreement.changed),
    signedOn: null,
    signedFileId: null,
    signers: [],
  };
  if (agreement && !agreement.supersededAt) {
    const { landlord, signedAt, archiveStatus } = agreement;
    const signers = agreement.parties.map((party) => ({
      key: party.id,
      name: party.expectedName,
      role: signingAs(party.role, party.expectedName, landlord),
      signature: party.fullName,
      signedAt: party.signedAt?.toISOString() ?? null,
      you: Boolean(party.userId) && party.userId === input.viewerId,
      mail: input.mails?.[party.id] ?? null,
    }));
    if (!signedAt) return { ...none, kind: 'OPEN', badge: awaiting, signers };
    const file = agreement.files.find(({ slot }) => slot === 'LEASE')?.documentId ?? null;
    return {
      ...none,
      kind:
        archiveStatus === 'ARCHIVED' && file
          ? 'SIGNED'
          : archiveStatus === 'PDF_FAILED'
            ? 'PDF_FAILED'
            : 'PDF_PENDING',
      badge: SIGNED_BADGE,
      signedOn: signedAt,
      signedFileId: archiveStatus === 'ARCHIVED' ? file : null,
      signers,
    };
  }
  if (eSignStatus === 'SIGNED')
    return {
      ...none,
      kind: 'RECORDED',
      badge: SIGNED_BADGE,
      signedOn: input.signedAt,
      signedFileId: input.leaseFileId,
    };
  if (eSignStatus === 'SIGNED_ELSEWHERE')
    return {
      ...none,
      kind: 'ELSEWHERE',
      badge: SIGNED_BADGE,
      signedOn: input.signedAt,
      signedFileId: input.leaseFileId,
    };
  if (eSignStatus === 'DECLINED')
    return { ...none, kind: 'DECLINED', badge: { tone: 'danger', label: 'Declined' } };
  if (eSignStatus === 'SENT' || eSignStatus === 'PARTIALLY_SIGNED')
    return { ...none, kind: 'OPEN', badge: awaiting };
  return { ...none, kind: 'NOT_SENT', badge: { tone: 'neutral', label: 'Not sent' } };
}

export type SignatureBanner = {
  title: string;
  detail: string;
  /** Red needs somebody here, blue waits for the others. */
  mark?: 'late' | 'way';
  /** At most one action; `tab` is the lease section it opens. */
  action: { label: string; tab: 'agreement' | 'documents'; ariaLabel: string };
};

/**
 * The one-row banner above the lease tabs, shown only when someone has to act: a missing signed
 * PDF, outstanding or declined signatures, or an active lease that was never sent.
 */
export function signatureBanner(
  summary: SignatureSummary,
  lease: { status: string },
  formatDate: (date: Date) => string,
): SignatureBanner | null {
  const { kind, signedOn, signers } = summary;
  const signed = signedOn ? `Signed ${formatDate(signedOn)}` : 'Marked signed';
  if (kind === 'PDF_FAILED')
    return {
      title: 'Signed PDF unavailable',
      detail: `${signed} · PDF not stored`,
      action: {
        label: 'Retry PDF',
        tab: 'agreement',
        ariaLabel: 'Retry PDF: check the signed PDF again from the agreement',
      },
    };
  // No signing record means no PDF to make: the signed copy is uploaded instead.
  if (kind === 'RECORDED' && !summary.signedFileId)
    return {
      title: 'Signed PDF unavailable',
      detail: `${signed} · PDF not stored`,
      action: {
        label: 'Upload PDF',
        tab: 'documents',
        ariaLabel: 'Upload PDF: add the signed agreement to the lease documents',
      },
    };
  // A draft is finished and sent from the lease builder, which the header already offers.
  const active = lease.status === 'ACTIVE';
  if (kind === 'DECLINED' && active)
    return {
      title: 'Signature declined',
      detail: '',
      mark: 'late',
      action: {
        label: 'Review agreement',
        tab: 'agreement',
        ariaLabel: 'Review agreement and send it again',
      },
    };
  if (kind === 'OPEN' && (active || lease.status === 'DRAFT'))
    return {
      title: 'Awaiting signatures',
      detail: signers.length
        ? `${signers.filter((signer) => signer.signedAt).length} of ${signers.length} signed`
        : 'Sent for signature',
      mark: 'way',
      action: {
        label: 'Review signatures',
        tab: 'agreement',
        ariaLabel: 'Review signatures on the lease agreement',
      },
    };
  if (kind === 'NOT_SENT' && active)
    return {
      title: summary.changed ? 'Changed since it was sent' : 'Not sent for signature',
      detail: '',
      mark: 'late',
      action: {
        label: summary.changed ? 'Send again' : 'Send for signature',
        tab: 'agreement',
        ariaLabel: `${summary.changed ? 'Send again' : 'Send for signature'} from the lease agreement`,
      },
    };
  return null;
}

const MONTH_DAYS = 30.44;
const utcDay = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());

export type TermProgress = {
  /** "Month 3 of 12", "Month 14", "Starts Dec 1, 2026", "Term ended Oct 31, 2027" or "Ended …". */
  label: string;
  /** "ends Oct 31, 2027", "11-month term" or "month to month". */
  detail: string;
  /** Elapsed share of a term with an end, while it runs. */
  percent: number | null;
};

/** Where today falls in the lease term, from the stored start and end dates. */
export function termProgress(
  lease: ClosedLease,
  now: Date,
  formatDate: (date: Date) => string,
  /** When the next lease on this home starts. */
  nextStart?: Date | null,
): TermProgress {
  const start = utcDay(lease.startDate);
  const end = utcDay(lease.endDate) + DAY;
  const months = Math.max(1, Math.round((end - start) / DAY / MONTH_DAYS));
  const today = utcDay(now);
  const term = lease.term === 'MONTHLY' ? 'month to month' : `${months}-month term`;
  const span = spanOf(lease, now, nextStart);
  if (lease.status === 'ENDED' || lease.status === 'TERMINATED')
    return {
      label: neverStarted(lease)
        ? 'Never started'
        : // Closed ahead of the date it was written for.
          utcDay(span.end) > today
          ? 'Ended'
          : `Ended ${formatDate(span.end)}`,
      detail: term,
      percent: null,
    };
  if (lease.status === 'DRAFT' || today < start)
    return { label: `Starts ${formatDate(lease.startDate)}`, detail: term, percent: null };
  const s = lease.startDate;
  const month = Math.max(
    1,
    (now.getUTCFullYear() - s.getUTCFullYear()) * 12 +
      (now.getUTCMonth() - s.getUTCMonth()) +
      (now.getUTCDate() >= s.getUTCDate() ? 1 : 0),
  );
  if (span.monthly) return { label: `Month ${month}`, detail: 'month to month', percent: null };
  // Only a move-out or a termination ends a lease, so the tenants may still live there.
  if (today >= end)
    return { label: `Term ended ${formatDate(span.end)}`, detail: term, percent: null };
  return {
    label: `Month ${Math.min(month, months)} of ${months}`,
    detail: `ends ${formatDate(lease.endDate)}`,
    percent: Math.min(100, Math.max(0, Math.round(((today - start) / (end - start)) * 100))),
  };
}

/** "1st", "2nd", "23rd", "11th". */
export function ordinal(day: number): string {
  const tens = day % 100;
  if (tens >= 11 && tens <= 13) return `${day}th`;
  return `${day}${{ 1: 'st', 2: 'nd', 3: 'rd' }[day % 10] ?? 'th'}`;
}

export type DocumentGroupKey = 'signed' | 'addendums' | 'inspections' | 'other';
export const DOCUMENT_GROUPS: { key: DocumentGroupKey; title: string }[] = [
  { key: 'signed', title: 'Signed agreement' },
  { key: 'addendums', title: 'Addendums' },
  { key: 'inspections', title: 'Inspections & IDs' },
  { key: 'other', title: 'Other files' },
];

/**
 * A lease document's group in the Lease documents card. Only the executed agreement is "Signed
 * agreement"; other uploads of kind LEASE stay with the other lease files, and so does an addendum that
 * was left out.
 */
export function documentGroup({
  kind,
  signed,
  acts,
}: Pick<FileEntry, 'kind' | 'acts'> & { signed?: boolean }): DocumentGroupKey {
  if (signed) return 'signed';
  if (kind === 'ADDENDUM' && acts.leave !== 'back') return 'addendums';
  if (kind === 'INSPECTION' || kind === 'ID') return 'inspections';
  return 'other';
}

/** "24 KB", "1.2 MB". */
export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The ledger's danger line: "October rent is past the 5-day grace period" or "October rent and 1
 * more charge are past …". Null when nothing is late.
 */
export function lateLine(
  rows: { status: string; description: string; balanceCents: number }[],
  graceDays: number,
): string | null {
  // Rows are newest first; name the oldest late charge.
  const late = rows.filter((r) => r.status === 'LATE' && r.balanceCents > 0).reverse();
  if (!late.length) return null;
  const more = late.length - 1;
  const grace = `past the ${graceDays}-day grace period`;
  return more
    ? `${late[0].description} and ${more} more ${more === 1 ? 'charge' : 'charges'} are ${grace}`
    : `${late[0].description} is ${grace}`;
}

/** Document kinds whose files carry personal identity data. */
export const isRestrictedKind = (kind: string) => kind === 'ID';

type OnLease = {
  tenantId: string;
  isPrimary: boolean;
  joinedOn: Date | null;
  tenant: { name: string; email: string | null };
};

/** Everyone on a lease, the primary tenant first, and then whoever moved out before the others. */
export function leasePeople(
  lease: {
    startDate: Date;
    tenants: readonly OnLease[];
    formerTenants: readonly (OnLease & { leftOn: Date })[];
  },
  formatDate: (date: Date) => string,
): LeasePerson[] {
  const here = lease.tenants.toSorted((a, b) => Number(b.isPrimary) - Number(a.isPrimary));
  const left = lease.formerTenants
    .filter(({ tenantId }) => !here.some((one) => one.tenantId === tenantId))
    .toSorted((a, b) => b.leftOn.getTime() - a.leftOn.getTime());
  return [...here.map((one) => ({ ...one, leftOn: null })), ...left].map(
    ({ tenantId: id, tenant: { name, email }, isPrimary, joinedOn, leftOn }) => {
      const since = joinedLater({ joinedOn }, lease);
      return {
        ...{ id, name, email },
        // Of one there is nothing to be said.
        isPrimary: isPrimary && !leftOn && here.length > 1,
        dates: leftOn ? `Moved out ${formatDate(leftOn)}` : since && `Since ${formatDate(since)}`,
      };
    },
  );
}
