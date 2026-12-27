import { createHash } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { z } from '@/lib/zod';
import { db } from '@/lib/db/client';
import { collided } from '@/lib/db/collided';
import { AccountError, openTenantAccount } from '@/lib/auth/accounts';
import { may } from '@/lib/auth/areas';
import { emailIs } from '@/lib/auth/email';
import { signedBy } from '@/lib/auth/policy';
import type { AuthSession } from '@/lib/auth/session';
import type { FileActor } from '@/lib/storage/types';
import { recordLeaseEvents } from '@/lib/leases/events';
import {
  CLAUSE_OPTIONS,
  OPTION_CHOICES,
  RULE_OPTIONS,
  DISCLOSURE_OPTIONS,
  type ClauseOption,
} from '@/lib/lease-create/clauses';
import { isOneDocument, refreshLeaseTerms, storedDraft } from '@/lib/lease-create/lease-terms';
import { validateAgreement } from '@/lib/lease-create/validation';
import { renewedLeaseId } from '@/lib/leases/core';
import { landlordProblem, tenantProblem } from './signers';
import type { EsignCallbackPayload, EsignEnvelope } from './types';
import { EsignError } from './types';
import { snapshotAddendums } from './attachments';
import { archiveSignedAgreement, runLeaseArchiveSweep } from './archive';
import { assertArchivableText } from './pdf-text';

export const SIGNED_LEASE_NAME = 'Signed lease agreement.pdf';
export const SIGNATURE_CONSENT_VERSION = 'lease-esign-v1';
export const SIGNATURE_CONSENT_TEXT =
  'I have reviewed this agreement and consent to sign it electronically. My typed full name is my signature on this agreement version.';

const emailSchema = z.string().trim().toLowerCase().email().max(254);
const NAME = 'Enter your full name.';
const PHONE = 'Enter a valid phone number.';
const signatureSchema = z
  .object({
    agreementId: z.string().min(1).max(200),
    snapshotHash: z.string().regex(/^[a-f0-9]{64}$/),
    fullName: z
      .string()
      .trim()
      .min(2, NAME)
      .max(200, NAME)
      .refine((value) => /\p{L}/u.test(value) && !/[\x00-\x1f\x7f]/.test(value), NAME),
    email: emailSchema,
    phone: z
      .string()
      .trim()
      .max(40, PHONE)
      .refine(
        (value) => /^\+?[\d\s().-]+$/.test(value) && /^\d{7,15}$/.test(value.replace(/\D/g, '')),
        PHONE,
      ),
    consent: z.literal(true, 'Check this box to sign.'),
    consentVersion: z.literal(SIGNATURE_CONSENT_VERSION),
  })
  .strict();
export type LeaseSignatureInput = z.infer<typeof signatureSchema>;

const include = { parties: { orderBy: { id: 'asc' as const } }, files: true };
type Agreement = Prisma.LeaseAgreementGetPayload<{ include: typeof include }>;
type Tx = Prisma.TransactionClient;

async function requireArchivableText(value: unknown, field?: string) {
  const text: string[] = [];
  JSON.stringify(value, (key, item) => {
    text.push(key);
    if (typeof item === 'string') text.push(item);
    return item;
  });
  try {
    await assertArchivableText(text.join('\n'));
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('PDF font does not support'))
      throw new EsignError(
        'The PDF fonts cannot yet render some of this text. Ask your manager to enable support for these characters before signing.',
        field,
        400,
        'UNSUPPORTED_PDF_TEXT',
      );
    throw new EsignError(
      'PDF preparation is temporarily unavailable. Please retry.',
      undefined,
      503,
      'PDF_UNAVAILABLE',
    );
  }
}
const denied = () =>
  new EsignError(
    'Signing agreement not found or unavailable.',
    undefined,
    404,
    'SIGNING_UNAVAILABLE',
  );
const conflict = (message: string) => new EsignError(message, undefined, 409, 'AGREEMENT_CONFLICT');

/** Stable serialization survives JSONB object key ordering and process restarts. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object')
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`;
  return JSON.stringify(value);
}

async function transaction<T>(client: PrismaClient, run: (tx: Tx) => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await client.$transaction(run, {
        isolationLevel: 'Serializable',
        maxWait: 10000,
        timeout: 20000,
      });
    } catch (error) {
      if (attempt >= 4 || !collided(error)) throw error;
    }
  }
}

async function lockLease(tx: Tx, organizationId: string, leaseId: string) {
  // Shared with database invalidation triggers; serializes sends, signatures and term edits.
  await tx.$queryRaw`SELECT "id" FROM "Lease" WHERE "id" = ${leaseId} AND "organizationId" = ${organizationId} FOR UPDATE`;
  const lease = await tx.lease.findFirst({
    where: { id: leaseId, organizationId },
    include: {
      unit: { include: { property: { include: { owner: true } } } },
      tenants: { include: { tenant: { include: { user: true } } }, orderBy: { tenantId: 'asc' } },
      draft: true,
    },
  });
  if (!lease) throw denied();
  return lease;
}
type Lease = Awaited<ReturnType<typeof lockLease>>;

export type SendOptions = {
  /** The manager who sends it, to be told once everyone has signed. */
  sentById?: string;
  /** Emails go out, so tenants who never signed in are given a login with the lease. */
  invites?: boolean;
};

/** Opens a login for every tenant without one. Only the emailed link can set its password. */
async function openLogins(tx: Tx, lease: Lease): Promise<Lease> {
  const without = lease.tenants.filter(({ tenant }) => !tenant.user?.passwordHash);
  for (const { tenant } of without)
    try {
      await openTenantAccount(tx, lease.organizationId, tenant.id);
    } catch (error) {
      if (!(error instanceof AccountError)) throw error;
      throw new EsignError(`${tenant.name} can’t sign online yet. ${error.message}`, 'tenantIds');
    }
  return without.length ? lockLease(tx, lease.organizationId, lease.id) : lease;
}

/** Everyone who has to sign. Throws when one of them cannot do it from their own account. */
async function requiredParties(tx: Tx, lease: Lease) {
  const owner = lease.unit.property.owner;
  const landlord = storedDraft(lease) as { lessorEmail?: string } | null;
  const unready = landlordProblem(owner, landlord?.lessorEmail);
  if (!owner || unready)
    throw new EsignError(`The landlord can’t sign online yet. ${unready}.`, 'lessorName');
  if (!lease.tenants.length) throw new EsignError('Add at least one tenant.', 'tenantIds');
  const parties = [
    {
      role: 'OWNER',
      userId: owner.id,
      tenantId: null,
      expectedName: owner.name,
      expectedEmail: owner.email.trim().toLowerCase(),
    },
    ...lease.tenants.map(({ tenant }) => {
      const problem = tenantProblem(tenant, lease.organizationId);
      if (!tenant.user || problem)
        throw new EsignError(`${tenant.name} can’t sign online yet. ${problem}.`, 'tenantIds');
      return {
        role: 'TENANT',
        userId: tenant.user.id,
        tenantId: tenant.id,
        expectedName: tenant.name,
        expectedEmail: tenant.user.email.trim().toLowerCase(),
      };
    }),
  ];
  if (
    new Set(parties.map((party) => party.userId)).size !== parties.length ||
    new Set(parties.map((party) => party.expectedEmail)).size !== parties.length
  )
    throw new EsignError('Everyone who signs needs their own account and email.');
  for (const party of parties) {
    if (!emailSchema.safeParse(party.expectedEmail).success)
      throw new EsignError('Every signing account needs a valid email.');
    // Whatever the case, an email is one person here; never silently pick one of two.
    if (
      (await tx.user.count({
        where: { organizationId: lease.organizationId, email: emailIs(party.expectedEmail) },
      })) !== 1
    )
      throw new EsignError(`${party.expectedEmail} belongs to multiple accounts.`);
  }
  return { owner, parties };
}

async function agreementSource(tx: Tx, lease: Lease, freezeFiles = false) {
  const { owner, parties } = await requiredParties(tx, lease);
  const wizard = (storedDraft(lease) ?? null) as Prisma.JsonValue;
  const landlord = wizard as { lessorName?: string } | null;
  // Leases from before the agreement was one document also carried these lists of fixed text.
  const lists = (isOneDocument(lease) ? null : wizard) as {
    clauses?: string[];
    options?: string[];
    rules?: string[];
    disclosures?: string[];
  } | null;
  const selectedText = (choices: ClauseOption[], ids: unknown) =>
    choices.filter((choice) => Array.isArray(ids) && ids.includes(choice.id));
  const property = lease.unit.property;
  const addendums = await snapshotAddendums(tx, lease.organizationId, lease.id, freezeFiles);
  const snapshot = {
    schemaVersion: 1,
    organizationId: lease.organizationId,
    leaseId: lease.id,
    property: {
      id: property.id,
      name: property.name,
      street: property.street,
      city: property.city,
      state: property.state,
      postalCode: property.postalCode,
    },
    unit: { id: lease.unitId, number: lease.unit.number },
    lessor: {
      name: landlord?.lessorName || owner.name,
      signingUserId: owner.id,
      signingName: owner.name,
      email: owner.email.trim().toLowerCase(),
    },
    startDate: lease.startDate.toISOString(),
    endDate: lease.endDate.toISOString(),
    monthlyRent: lease.monthlyRent.toString(),
    deposit: lease.deposit.toString(),
    lateFee: lease.lateFee.toString(),
    graceDays: lease.graceDays,
    rentDueDay: lease.rentDueDay,
    prorateFirstMonth: lease.prorateFirstMonth,
    moveInFee: lease.moveInFee.toString(),
    petDeposit: lease.petDeposit.toString(),
    occupants: lease.occupants,
    templateId: lease.templateId,
    templateVersion: lease.templateVersion,
    termsSnapshot: lease.termsSnapshot,
    wizard,
    renewsLeaseId: renewedLeaseId(lease),
    selectedText: {
      clauses: selectedText(CLAUSE_OPTIONS, lists?.clauses),
      options: selectedText(OPTION_CHOICES, lists?.options),
      rules: selectedText(RULE_OPTIONS, lists?.rules),
      disclosures: selectedText(DISCLOSURE_OPTIONS, lists?.disclosures),
    },
    parties,
    consentVersion: SIGNATURE_CONSENT_VERSION,
    consentText: SIGNATURE_CONSENT_TEXT,
    ...(addendums.length ? { addendums } : {}),
  };
  return {
    parties,
    snapshot,
    snapshotHash: createHash('sha256').update(canonical(snapshot)).digest('hex'),
    addendums,
  };
}

function envelope(agreement: Agreement): EsignEnvelope {
  const signedCount = agreement.parties.filter((party) => party.signedAt).length;
  return {
    id: agreement.id,
    provider: 'internal',
    leaseId: agreement.leaseId,
    version: agreement.version,
    snapshotHash: agreement.snapshotHash,
    archiveStatus: agreement.archiveStatus,
    archivedAt: agreement.archivedAt?.toISOString() ?? null,
    archiveDocumentId: agreement.files.find((file) => file.slot === 'LEASE')?.documentId ?? null,
    archiveNextAttemptAt: agreement.archiveNextAttemptAt?.toISOString() ?? null,
    archiveError: agreement.archiveLastError,
    status: agreement.supersededAt
      ? 'NOT_SENT'
      : agreement.signedAt
        ? 'SIGNED'
        : signedCount
          ? 'PARTIALLY_SIGNED'
          : 'SENT',
    signers: agreement.parties.map((party) => ({
      id: party.id,
      name: party.expectedName,
      email: party.expectedEmail,
      role: party.role as 'OWNER' | 'TENANT',
      signedAt: party.signedAt?.toISOString() ?? null,
      signature: party.fullName,
    })),
    sentAt: agreement.createdAt.toISOString(),
    signedAt: agreement.signedAt?.toISOString() ?? null,
  };
}
const latestAgreement = (tx: Tx, organizationId: string, leaseId: string) =>
  tx.leaseAgreement.findFirst({
    where: { organizationId, leaseId },
    orderBy: { version: 'desc' },
    include,
  });

/**
 * What would stop this lease from being sent, checked before it is started. Null when nothing does.
 * With `invites`, tenants without a login are given theirs here, as that can be what stops it.
 */
export async function signingProblem(
  organizationId: string,
  leaseId: string,
  client: PrismaClient = db,
  { invites = false }: Pick<SendOptions, 'invites'> = {},
): Promise<{ message: string; field?: string } | null> {
  return transaction(client, async (tx) => {
    const lease = await lockLease(tx, organizationId, leaseId);
    try {
      await requiredParties(tx, invites ? await openLogins(tx, lease) : lease);
      await requireArchivableText(storedDraft(lease));
      return null;
    } catch (error) {
      if (error instanceof EsignError) return { message: error.message, field: error.field };
      throw error;
    }
  });
}

/** Trusted manager-service compatibility entry point. HTTP callers must use the authenticated API. */
export async function sendLeaseForSignature(
  organizationId: string,
  leaseId: string,
  client: PrismaClient = db,
  { sentById, invites = false }: SendOptions = {},
): Promise<EsignEnvelope> {
  return transaction(client, async (tx) => {
    let lease = await lockLease(tx, organizationId, leaseId);
    if (!['DRAFT', 'ACTIVE'].includes(lease.status))
      throw conflict('This lease is no longer open for signing.');
    if (lease.eSignStatus === 'SIGNED_ELSEWHERE')
      throw conflict('This lease was signed outside the app. Renew it to send a new one.');
    // Never fabricate individual proof for a historical, already-signed lease.
    if (lease.eSignStatus === 'SIGNED' && !(await latestAgreement(tx, organizationId, leaseId)))
      throw conflict(
        'This historical signed lease has no individual signing record. Create a renewal or amendment.',
      );
    if (isOneDocument(lease)) {
      // The wording follows the lease's current numbers, tenants and home before it is frozen.
      const draft = await refreshLeaseTerms(tx, organizationId, leaseId);
      const [problem] = draft ? Object.values(validateAgreement(draft)) : [];
      if (problem) throw new EsignError(problem, 'agreement', 409, 'AGREEMENT_UNFINISHED');
      lease = await lockLease(tx, organizationId, leaseId);
    }
    if (invites) lease = await openLogins(tx, lease);
    const previous = await latestAgreement(tx, organizationId, leaseId);
    const source = await agreementSource(tx, lease, true);
    await requireArchivableText(source.snapshot);
    if (previous && !previous.supersededAt && previous.snapshotHash === source.snapshotHash)
      return envelope(previous);
    if (previous && !previous.supersededAt)
      await tx.leaseAgreement.update({
        where: { id: previous.id },
        data: { supersededAt: new Date() },
      });
    const created = await tx.leaseAgreement.create({
      data: {
        organizationId,
        leaseId,
        version: (previous?.version ?? 0) + 1,
        snapshot: source.snapshot,
        snapshotHash: source.snapshotHash,
        sentById,
        parties: { create: source.parties },
      },
      include,
    });
    for (const addendum of source.addendums)
      await tx.leaseAgreementFile.create({
        data: {
          organizationId,
          agreementId: created.id,
          documentId: addendum.documentId,
          slot: `ADDENDUM:${addendum.documentId}`,
          sha256: addendum.sha256,
        },
      });
    await tx.lease.update({
      where: { id: leaseId },
      data: { eSignStatus: 'SENT', signedAt: null },
    });
    await recordLeaseEvents(
      tx,
      organizationId,
      leaseId,
      source.parties.map((party) => ({
        kind: 'SENT',
        tenantId: party.tenantId,
        message: party.tenantId ? null : party.expectedName,
      })),
    );
    return envelope(created);
  });
}

/** Whether a copy still says what the lease, its people and its addendums say. */
async function saysTheSame(tx: Tx, lease: Lease, agreement: Agreement): Promise<boolean> {
  try {
    return (await agreementSource(tx, lease)).snapshotHash === agreement.snapshotHash;
  } catch (error) {
    if (!(error instanceof EsignError)) throw error;
    return false;
  }
}

const isCurrent = async (tx: Tx, lease: Lease, agreement: Agreement) =>
  !agreement.supersededAt && (await saysTheSame(tx, lease, agreement));

/** Whether the lease as sent can still be signed. False when nothing was sent. */
export const sentCopyIsCurrent = (
  organizationId: string,
  leaseId: string,
  client: PrismaClient = db,
): Promise<boolean> =>
  transaction(client, async (tx) => {
    const lease = await lockLease(tx, organizationId, leaseId);
    const agreement = await latestAgreement(tx, organizationId, leaseId);
    return Boolean(agreement) && isCurrent(tx, lease, agreement!);
  });

/** Whether the lease still says what was last sent, also after that was taken back. */
export const sentCopyMatches = (
  organizationId: string,
  leaseId: string,
  client: PrismaClient = db,
): Promise<boolean> =>
  transaction(client, async (tx) => {
    const lease = await lockLease(tx, organizationId, leaseId);
    const agreement = await latestAgreement(tx, organizationId, leaseId);
    return Boolean(agreement) && saysTheSame(tx, lease, agreement!);
  });

/** Trusted organization-scoped manager read, retained for existing callers. */
export async function getLeaseSignStatus(
  organizationId: string,
  leaseId: string,
  client: PrismaClient = db,
): Promise<EsignEnvelope> {
  const result = await transaction(client, async (tx) => {
    const lease = await lockLease(tx, organizationId, leaseId);
    const agreement = await latestAgreement(tx, organizationId, leaseId);
    // Signed on paper, whatever was sent before that.
    if (agreement && lease.eSignStatus !== 'SIGNED_ELSEWHERE') {
      // What was signed stands, also where both sides have agreed on something else since.
      const current =
        !agreement.supersededAt &&
        (Boolean(agreement.signedAt) || (await saysTheSame(tx, lease, agreement)));
      return { ...envelope(agreement), ...(!current ? { status: 'NOT_SENT' as const } : {}) };
    }
    return {
      id: '',
      provider: 'internal',
      leaseId,
      status: lease.eSignStatus,
      signers: [],
      sentAt: null,
      signedAt: lease.signedAt?.toISOString() ?? null,
      archiveStatus: 'LEGACY_UNKNOWN',
    };
  });
  return refreshArchive(result, organizationId, client);
}

async function refreshArchive<T extends EsignEnvelope>(
  result: T,
  organizationId: string,
  client: PrismaClient,
): Promise<T> {
  // Authorization/lease lookup is complete before consuming any work. Retry older signed versions too.
  await runLeaseArchiveSweep(organizationId, client, { leaseId: result.leaseId, limit: 2 }).catch(
    () => undefined,
  );
  if (!result.id) return result;
  const current = await client.leaseAgreement
    .findFirst({ where: { id: result.id, organizationId }, include })
    .catch(() => null);
  if (!current) return result;
  const state = envelope(current);
  return {
    ...result,
    archiveStatus: state.archiveStatus,
    archivedAt: state.archivedAt,
    archiveDocumentId: state.archiveDocumentId,
    archiveNextAttemptAt: state.archiveNextAttemptAt,
    archiveError: state.archiveError,
  };
}

async function currentUser(tx: Tx, session: AuthSession) {
  if (!session || session.expiresAt <= Date.now() / 1000) throw denied();
  const user = await tx.user.findFirst({
    where: { id: session.subjectId, organizationId: session.organizationId },
    include: { tenant: true },
  });
  if (
    !user ||
    user.updatedAt.getTime() !== session.authVersion ||
    user.role !== session.role ||
    (user.role === 'TENANT' && user.tenant?.id !== session.tenantId)
  )
    throw denied();
  return user;
}

async function accessibleAgreement(
  tx: Tx,
  session: AuthSession,
  leaseId: string,
  forSigning: boolean,
) {
  const user = await currentUser(tx, session);
  const lease = await lockLease(tx, session.organizationId, leaseId);
  const isParty = ({ userId }: { userId: string }) => userId === user.id;
  const tenant = user.role === 'TENANT' ? user.tenant : null;
  const isOnIt = lease.tenants.some(({ tenantId }) => tenantId === tenant?.id);
  if (tenant && !isOnIt) {
    // Somebody who left keeps what they signed, whatever the others have signed since.
    const kept =
      !forSigning &&
      (await tx.leaseAgreement.findFirst({
        where: { leaseId, organizationId: session.organizationId, ...signedBy(tenant.id) },
        orderBy: { version: 'desc' },
        include,
      }));
    if (!kept) throw denied();
    return { user, lease, agreement: kept, party: kept.parties.find(isParty) };
  }
  const agreement = await latestAgreement(tx, session.organizationId, leaseId);
  if (!agreement) throw denied();
  const party = agreement.parties.find(isParty);
  // Somebody who moved in with the others later reads what those have signed.
  const reads = may(user, 'LEASING') || (isOnIt && agreement.signedAt);
  if (!party && (forSigning || !reads)) throw denied();
  if (
    party &&
    ((party.role === 'OWNER' &&
      (lease.unit.property.ownerId !== user.id || !['OWNER', 'MANAGER'].includes(user.role))) ||
      (party.role === 'TENANT' && (!tenant || tenant.id !== party.tenantId)))
  )
    throw denied();
  if (!agreement.signedAt && !['DRAFT', 'ACTIVE'].includes(lease.status))
    throw conflict('This lease is no longer open for signing.');
  if (lease.eSignStatus === 'SIGNED_ELSEWHERE') throw conflict('This lease was signed on paper.');
  if (agreement.supersededAt)
    throw conflict('The agreement changed. Ask the manager to send a new version.');
  // What everyone has signed stands, and stays open to them when a name or an email changes later.
  if (
    !agreement.signedAt &&
    (await agreementSource(tx, lease)).snapshotHash !== agreement.snapshotHash
  )
    throw conflict(
      'The agreement or signer identities changed. Ask the manager to send a new version.',
    );
  return { user, lease, agreement, party };
}

/**
 * Narrow signing access for the landlord's signer and the tenants; no general owner permissions.
 * Only reads, so a page can show the agreement without waiting for a PDF to be stored.
 */
export const readSigningAgreement = (
  session: AuthSession,
  leaseId: string,
  client: PrismaClient = db,
) =>
  transaction(client, async (tx) => {
    const { agreement, party } = await accessibleAgreement(tx, session, leaseId, false);
    return {
      ...envelope(agreement),
      snapshot: agreement.snapshot,
      myPartyId: party?.id ?? null,
      consentVersion: SIGNATURE_CONSENT_VERSION,
      consentText: SIGNATURE_CONSENT_TEXT,
    };
  });

/** The same, after another try at any signed PDF that is not stored yet. */
export async function getSigningAgreement(
  session: AuthSession,
  leaseId: string,
  client: PrismaClient = db,
) {
  const result = await readSigningAgreement(session, leaseId, client);
  return refreshArchive(result, session.organizationId, client);
}

/** The session comes from getSession(), never from JSON. Identity and timestamp are server-owned. */
export async function submitLeaseSignature(
  session: AuthSession,
  leaseId: string,
  input: unknown,
  client: PrismaClient = db,
): Promise<EsignEnvelope> {
  const parsed = signatureSchema.safeParse(input);
  if (!parsed.success)
    throw new EsignError(
      parsed.error.issues[0]?.message ?? 'Invalid signature.',
      parsed.error.issues[0]?.path.join('.'),
    );
  const value = parsed.data;
  await requireArchivableText(value.fullName, 'fullName');
  const result = await transaction(client, async (tx) => {
    const { user, agreement, party } = await accessibleAgreement(tx, session, leaseId, true);
    if (!party) throw denied();
    if (agreement.id !== value.agreementId || agreement.snapshotHash !== value.snapshotHash)
      throw conflict('Review the current agreement before signing.');
    if (value.email !== party.expectedEmail || value.email !== user.email.trim().toLowerCase())
      throw new EsignError(
        'Use the email of your designated signing account.',
        'email',
        403,
        'SIGNER_MISMATCH',
      );
    if (party.signedAt) {
      if (
        party.fullName !== value.fullName ||
        party.email !== value.email ||
        party.phone !== value.phone ||
        party.consentVersion !== value.consentVersion
      )
        throw conflict('Your recorded signature cannot be replaced.');
      return envelope(agreement);
    }
    const signedAt = new Date();
    await tx.leaseAgreementParty.update({
      where: { id: party.id },
      data: {
        fullName: value.fullName,
        email: value.email,
        phone: value.phone,
        consent: true,
        consentVersion: value.consentVersion,
        signedAt,
        authenticatedSubjectId: user.id,
        authenticatedEmail: user.email,
        authenticationVersion: BigInt(session.authVersion),
        sessionIssuedAt: session.issuedAt,
      },
    });
    const allSigned = agreement.parties.every(
      (candidate) => candidate.id === party.id || candidate.signedAt,
    );
    await tx.lease.update({
      where: { id: leaseId },
      data: {
        eSignStatus: allSigned ? 'SIGNED' : 'PARTIALLY_SIGNED',
        signedAt: allSigned ? signedAt : null,
      },
    });
    if (allSigned)
      await tx.leaseAgreement.update({
        where: { id: agreement.id },
        data: { signedAt, archiveStatus: 'PDF_PENDING' },
      });
    await recordLeaseEvents(tx, session.organizationId, leaseId, [
      {
        kind: 'SIGNED',
        tenantId: party.tenantId,
        actorName: value.fullName,
        createdAt: signedAt,
      },
      ...(allSigned
        ? [
            {
              kind: 'COMPLETED' as const,
              createdAt: signedAt,
            },
          ]
        : []),
    ]);
    return envelope(
      await tx.leaseAgreement.findUniqueOrThrow({ where: { id: agreement.id }, include }),
    );
  });
  if (result.signedAt) await archiveSignedAgreement(session.organizationId, result.id, client);
  // The signing success survives PDF failure and reports its independently stored status.
  return refreshArchive(result, session.organizationId, client);
}

/** Retired compatibility entry points: callbacks cannot attest to individual consent or identity. */
export async function handleEsignCallback(
  _organizationId: string,
  _actor: FileActor,
  _payload: EsignCallbackPayload,
  _client: PrismaClient = db,
): Promise<EsignEnvelope> {
  void _client;
  throw new EsignError(
    'Each designated party must sign separately through their authenticated signing account.',
    undefined,
    410,
    'BULK_SIGNING_RETIRED',
  );
}
export async function completeMockSigning(
  _organizationId: string,
  _actor: FileActor,
  _leaseId: string,
  _client: PrismaClient = db,
): Promise<EsignEnvelope> {
  void _client;
  throw new EsignError(
    'Each designated party must sign separately through their authenticated signing account.',
    undefined,
    410,
    'BULK_SIGNING_RETIRED',
  );
}
