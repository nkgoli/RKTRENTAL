import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { may } from '@/lib/auth/areas';
import type { AuthSession } from '@/lib/auth/session';
import { companyOf, companyParts } from '@/lib/company/load';
import { lastLeases } from '@/lib/leasing/applicants';
import { titleOf } from '@/lib/listings/offered';
import { mailHtml, mailSubject, mailText, signedBy, type MailContent } from '@/lib/mail/layout';
import { applyMail } from '@/lib/mail/messages';
import {
  boundedSend,
  reminderTransport,
  type ReminderTransport,
} from '@/lib/notifications/reminder-transport';
import {
  applicantFacts,
  applicantInput,
  createInvitationInput,
  createInvitationToken,
  FROM_LISTING,
  invitationLink,
  invitationOrigin,
  InvitationError,
  INVITATION_LIFETIME_MS,
  managerInvitationInput,
  tokenHash,
  type InvitationEnvironment,
  type InvitedBy,
} from './invitation-policy';
import { unitLabel } from '@/lib/properties/format';

export type Manager = Pick<AuthSession, 'role' | 'areas' | 'organizationId' | 'subjectId'>;
/** Only managers invite, and helpers who find the tenants for them. */
export function invitedBy(actor: Manager): InvitedBy {
  const { organizationId, subjectId } = actor;
  if (!may(actor, 'LEASING') || !organizationId || !subjectId)
    throw new InvitationError('Manager access required.', 403);
  return { organizationId, createdBy: subjectId };
}
/** A home that is archived, or whose property is, takes no applications. */
export const isArchived = ({
  status,
  property,
}: {
  status: string;
  property: { archivedAt: Date | null };
}) => status === 'ARCHIVED' || Boolean(property.archivedAt);
export const invitationParts = {
  organization: { select: companyParts },
  unit: { include: { property: true, listing: { select: { showsAddress: true } } } },
  attempts: { orderBy: { createdAt: 'desc' as const }, take: 10 },
} satisfies Prisma.ApplicationInvitationInclude;
export async function getManagerInvitation(actor: Manager, id: string, client: PrismaClient = db) {
  invitedBy(actor);
  const row = await client.applicationInvitation.findFirst({
    where: { id, organizationId: actor.organizationId },
    include: {
      ...invitationParts,
      // What came of it. That can be about another home by now.
      application: { select: { id: true, unitId: true, unit: { select: { propertyId: true } } } },
    },
  });
  if (!row) throw new InvitationError('Invitation not found.', 404);
  return row;
}
async function lock(tx: Prisma.TransactionClient, id: string, organizationId?: string) {
  if (organizationId)
    await tx.$queryRaw`SELECT id FROM "ApplicationInvitation" WHERE id = ${id} AND "organizationId" = ${organizationId} FOR UPDATE`;
  else await tx.$queryRaw`SELECT id FROM "ApplicationInvitation" WHERE id = ${id} FOR UPDATE`;
}
type Invitation = Prisma.ApplicationInvitationGetPayload<object>;
/** Asked before the last tenants moved in: that was about another time the home was free. */
async function isPast(
  tx: Prisma.TransactionClient,
  { organizationId, unitId, createdAt }: Invitation,
) {
  const last = (await lastLeases(organizationId, [unitId], new Date(), tx)).get(unitId);
  return Boolean(last && createdAt < last.startDate);
}
/** Whether somebody can be asked once more, because nothing of the first time counts any more. */
async function isOver(tx: Prisma.TransactionClient, row: Invitation, askedBy: string) {
  if (await isPast(tx, row)) return true;
  if (!row.applicationId) return false;
  const { status, unitId } = await tx.application.findUniqueOrThrow({
    where: { id: row.applicationId },
    select: { status: true, unitId: true },
  });
  return (
    unitId !== row.unitId ||
    status === 'WITHDRAWN' ||
    // Whoever asks on the page of the home isn't told that way what was decided.
    (status === 'DECLINED' && askedBy !== FROM_LISTING)
  );
}
/** One home has one invitation for an address. */
type Own = Pick<Invitation, 'organizationId' | 'unitId' | 'applicantEmail'>;
/** The invitation of an address, as it is until this transaction ends. */
async function theirs(tx: Prisma.TransactionClient, own: Own) {
  const where = { organizationId_unitId_applicantEmail: own };
  const found = await tx.applicationInvitation.findUnique({ where, select: { id: true } });
  if (!found) return null;
  await lock(tx, found.id);
  return tx.applicationInvitation.findUnique({ where });
}
/** Whoever makes one for a landlord, or gives one another address, does so one after the other. */
const oneByOne = (tx: Prisma.TransactionClient, organizationId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${organizationId}))`;
/** A link that works for a while from now on. */
const newLink = (env: InvitationEnvironment, now = new Date()) => ({
  ...createInvitationToken(env),
  expiresAt: new Date(now.getTime() + INVITATION_LIFETIME_MS),
});
export async function createInvitation(
  actor: Manager,
  raw: unknown,
  client: PrismaClient = db,
  env: InvitationEnvironment = process.env,
) {
  return addInvitation(invitedBy(actor), raw, client, env);
}
/** An invitation for somebody, or the one they have already. */
export async function addInvitation(
  { organizationId, createdBy }: InvitedBy,
  raw: unknown,
  client: PrismaClient = db,
  env: InvitationEnvironment = process.env,
) {
  const input = createInvitationInput.parse(raw);
  invitationOrigin(env);
  const now = new Date();
  const link = newLink(env, now);
  return client.$transaction(async (tx) => {
    await oneByOne(tx, organizationId);
    const unit = await tx.unit.findFirst({
      where: {
        id: input.unitId,
        propertyId: input.propertyId,
        organizationId,
        status: { not: 'ARCHIVED' },
        property: { archivedAt: null, organizationId },
      },
    });
    if (!unit)
      throw new InvitationError('Choose a unit in an active property in your organization.', 404);
    const replay = await tx.applicationInvitation.findUnique({
      where: { organizationId_requestKey: { organizationId, requestKey: input.requestKey } },
    });
    if (replay) {
      if (
        replay.unitId !== input.unitId ||
        replay.applicantEmail !== input.email ||
        replay.applicantName !== input.fullName
      )
        throw new InvitationError('This request was already used. Reload the form.', 409);
      return replay;
    }
    const own = { organizationId, unitId: unit.id, applicantEmail: input.email };
    const earlier = await theirs(tx, own);
    if (earlier && !(await isOver(tx, earlier, createdBy))) return earlier;
    const fresh = {
      applicantName: input.fullName,
      createdBy,
      requestKey: input.requestKey,
      ...link,
      createdAt: now,
    };
    if (!earlier) return tx.applicationInvitation.create({ data: { ...own, ...fresh } });
    // It begins again. The application that came of it then stays as it is.
    return tx.applicationInvitation.update({
      where: { id: earlier.id },
      data: {
        ...fresh,
        generation: { increment: 1 },
        draftName: null,
        draft: Prisma.DbNull,
        draftSavedAt: null,
        submittedAt: null,
        applicationId: null,
      },
    });
  });
}
/** They asked for the link themselves, and may not know more of the home than its page says. */
const asked = ({ createdBy }: Pick<InvitedBy, 'createdBy'>) => createdBy === FROM_LISTING;
type InvitedTo = Pick<InvitedBy, 'createdBy'> & {
  unit: Parameters<typeof titleOf>[0] & {
    property: { name: string };
    listing: { showsAddress: boolean } | null;
  };
};
/** What the home is called for whoever applies. */
export const invitedHome = (row: InvitedTo): string =>
  asked(row)
    ? titleOf(row.unit, row.unit.listing?.showsAddress ?? false)
    : unitLabel(row.unit.property, row.unit);
export const invitationMail = (
  row: InvitedTo & {
    applicantName: string;
    expiresAt: Date;
    organization: Parameters<typeof companyOf>[0];
  },
  url: string,
): MailContent =>
  signedBy(
    applyMail({
      home: invitedHome(row),
      url,
      until: row.expiresAt,
      invited: asked(row) ? undefined : row.applicantName,
      from: row.organization.name,
    }),
    companyOf(row.organization),
  );
export function invitationMessage(
  row: Parameters<typeof invitationMail>[0] & { tokenCipher: string },
  env: InvitationEnvironment = process.env,
) {
  const content = invitationMail(row, invitationLink(row.tokenCipher, env));
  return {
    subject: mailSubject(content),
    body: mailText(content),
    html: mailHtml(content),
    senderName: content.from,
  };
}
export async function manageInvitation(
  actor: Manager,
  id: string,
  raw: unknown,
  client: PrismaClient = db,
  env: InvitationEnvironment = process.env,
  transportFactory = reminderTransport,
) {
  return changeInvitation(invitedBy(actor), id, raw, client, env, transportFactory);
}
/** Sends its email, or gives it a new link once the old one has run out. */
export async function changeInvitation(
  { organizationId, createdBy }: InvitedBy,
  id: string,
  raw: unknown,
  client: PrismaClient = db,
  env: InvitationEnvironment = process.env,
  transportFactory = reminderTransport,
) {
  const input = managerInvitationInput.parse(raw);
  let transport: ReminderTransport | undefined;
  const prepared = await client.$transaction(async (tx) => {
    await lock(tx, id, organizationId);
    const row = await tx.applicationInvitation.findFirst({
      where: { id, organizationId },
      include: invitationParts,
    });
    if (!row) throw new InvitationError('Invitation not found.', 404);
    const replay = await tx.applicationInvitationAttempt.findUnique({
      where: { invitationId_requestKey: { invitationId: id, requestKey: input.requestKey } },
    });
    if (replay) return { attempt: replay, dispatch: false, row };
    if (row.generation !== input.generation)
      throw new InvitationError('The invitation changed. Reload before continuing.', 409);
    if (row.submittedAt)
      throw new InvitationError('This application has already been submitted.', 409);
    if (isArchived(row.unit))
      throw new InvitationError('This home is no longer accepting applications.', 409);
    if (input.intent === 'renew') {
      if (row.expiresAt > new Date())
        throw new InvitationError(
          'This link is still active. Copy or resend the existing invitation.',
          409,
        );
      invitationOrigin(env);
      await tx.applicationInvitation.update({
        where: { id },
        data: { ...newLink(env), generation: { increment: 1 } },
      });
      return null;
    }
    if (row.expiresAt <= new Date())
      throw new InvitationError('This link has expired. Renew it before sending.', 410);
    // An email takes less than half of it, so by then a last one is through, or nobody knows. It can be
    // sent again all the same: to get an invitation twice is better than to wait for it.
    const latest = row.attempts.find((a) => a.generation === row.generation);
    if (
      latest &&
      !['UNCONFIGURED', 'FAILED'].includes(latest.status) &&
      Date.now() - latest.createdAt.getTime() < 60_000
    )
      throw new InvitationError('Wait a minute before sending it again.', 429);
    const count = await tx.applicationInvitationAttempt.count({
      where: { invitationId: id, generation: row.generation },
    });
    if (count >= 10)
      throw new InvitationError(
        'The email attempt limit has been reached. Copy the existing link instead.',
        429,
      );
    const message = invitationMessage(row, env);
    let unavailable = false;
    try {
      transport = await transportFactory(organizationId, 'EMAIL', client, env);
    } catch {
      unavailable = true;
    }
    const attempt = await tx.applicationInvitationAttempt.create({
      data: {
        invitationId: id,
        generation: row.generation,
        requestKey: input.requestKey,
        createdBy,
        status: unavailable ? 'UNCONFIGURED' : 'SENDING',
        provider: transport?.name,
        errorCode: unavailable ? 'TRANSPORT_UNAVAILABLE' : null,
        finishedAt: unavailable ? new Date() : null,
      },
    });
    return { attempt, dispatch: !unavailable, row, message };
  });
  if (!prepared?.dispatch || !transport || !prepared.message) return;
  // A committed claim precedes the external effect. Nothing but a person sends it once more.
  const result = await boundedSend(transport, {
    id: prepared.attempt.id,
    recipient: prepared.row.applicantEmail,
    ...prepared.message,
  });
  // It is gone if the invitation was withdrawn meanwhile.
  await client.applicationInvitationAttempt.updateMany({
    where: { id: prepared.attempt.id },
    data: {
      status: result.status === 'DELIVERED' ? 'ACCEPTED' : result.status,
      providerId: result.providerId,
      errorCode: result.errorCode,
      finishedAt: new Date(),
    },
  });
}
type Corrected = { fullName: string; email: string; unitId: string };
/** An invitation that nobody has applied with yet, for its landlord to change. */
async function unused(tx: Prisma.TransactionClient, organizationId: string, id: string) {
  await lock(tx, id, organizationId);
  const row = await tx.applicationInvitation.findFirst({ where: { id, organizationId } });
  if (!row) throw new InvitationError('This invitation is gone. Reload the page.', 404);
  if (row.submittedAt)
    throw new InvitationError('This application has already been submitted.', 409);
  return row;
}
/**
 * Puts right who was invited, or to which home, and says whether it has a new link. It has one for
 * another address or home, which still has to be sent; the old one is no good any more.
 */
export async function correctInvitation(
  { organizationId, createdBy }: InvitedBy,
  id: string,
  { fullName, email, unitId }: Corrected,
  client: PrismaClient = db,
  env: InvitationEnvironment = process.env,
): Promise<boolean> {
  return client.$transaction(async (tx) => {
    await oneByOne(tx, organizationId);
    const row = await unused(tx, organizationId, id);
    const [readdressed, moved] = [email !== row.applicantEmail, unitId !== row.unitId];
    const renewed = readdressed || moved;
    if (moved) {
      const unit = await tx.unit.findFirst({
        where: { id: unitId, organizationId },
        select: { status: true, property: { select: { archivedAt: true } } },
      });
      if (!unit || isArchived(unit)) throw new InvitationError('Choose a home.', 404, 'home');
    }
    if (renewed) {
      const other = await theirs(tx, { organizationId, unitId, applicantEmail: email });
      if (other && !(await isOver(tx, other, createdBy)))
        throw new InvitationError(
          `They have ${other.submittedAt ? 'applied' : 'an invitation'} for this home already.`,
          409,
          'email',
        );
      // As when they are asked once more: what came of the first time stays.
      if (other) await tx.applicationInvitation.delete({ where: { id: other.id } });
    }
    await tx.applicationInvitation.update({
      where: { id },
      data: {
        ...{ applicantName: fullName, applicantEmail: email, unitId },
        draftName: row.draftName && fullName,
        ...(renewed && { ...newLink(env), generation: { increment: 1 } }),
        // Nobody reads what was filled in with the link of another address.
        ...(readdressed && { draftName: null, draft: Prisma.DbNull, draftSavedAt: null }),
      },
    });
    return renewed;
  });
}
/** Takes an invitation back. Its link is no good any more, and they can be asked once more. */
export async function withdrawInvitation(
  { organizationId }: Pick<InvitedBy, 'organizationId'>,
  id: string,
  client: PrismaClient = db,
) {
  await client.$transaction(async (tx) => {
    await unused(tx, organizationId, id);
    await tx.applicationInvitation.delete({ where: { id } });
  });
}
export async function getApplicantInvitation(token: string, client: PrismaClient = db) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  const row = await client.applicationInvitation.findUnique({
    where: { tokenHash: tokenHash(token) },
    include: invitationParts,
  });
  if (!row || row.expiresAt <= new Date() || isArchived(row.unit)) return null;
  return row;
}
/** Keeps what they filled in, or hands it in. `application` is there once it has just come of it. */
export async function completeInvitation(
  raw: unknown,
  client: PrismaClient = db,
): Promise<{ submitted: boolean; application?: string }> {
  const parsed = applicantInput.safeParse(raw);
  if (!parsed.success) {
    if (parsed.error.issues.some(({ path }) => path[0] === 'fullName'))
      throw new InvitationError('Enter your full name.', 400, 'fullName');
    throw parsed.error;
  }
  const input = parsed.data;
  const { phone, monthlyIncome, moveInDate } = input;
  const facts = input.intent === 'submit' ? applicantFacts(input) : null;
  if (facts && !input.confirmed)
    throw new InvitationError('Confirm that your details are accurate.', 400, 'confirmed');
  return client.$transaction(async (tx) => {
    const found = await tx.applicationInvitation.findUnique({
      where: { tokenHash: tokenHash(input.token) },
      select: { id: true },
    });
    if (!found) throw new InvitationError('This invitation is invalid or has expired.', 410);
    await lock(tx, found.id);
    const row = await tx.applicationInvitation.findUnique({
      where: { id: found.id },
      include: { unit: { include: { property: true } } },
    });
    // Recheck after taking the lock: while this request waited, the invitation may have been
    // withdrawn, or have got another link.
    if (
      row?.tokenHash !== tokenHash(input.token) ||
      row.expiresAt <= new Date() ||
      isArchived(row.unit)
    )
      throw new InvitationError('This invitation is invalid or has expired.', 410);
    if (row.submittedAt) return { submitted: true };
    if (input.intent === 'save') {
      await tx.applicationInvitation.update({
        where: { id: row.id },
        data: {
          draftName: input.fullName,
          draft: { phone, monthlyIncome, moveInDate },
          draftSavedAt: new Date(),
        },
      });
      return { submitted: false };
    }
    const application = await tx.application.create({
      data: {
        organizationId: row.organizationId,
        unitId: row.unitId,
        applicantName: input.fullName,
        applicantEmail: row.applicantEmail,
        ...facts,
        status: 'SUBMITTED',
      },
    });
    await tx.applicationInvitation.update({
      where: { id: row.id },
      data: { applicationId: application.id, submittedAt: new Date(), draftName: input.fullName },
    });
    // Screening consent is deliberately absent: submitting an application is not screening authorization.
    return { submitted: true, application: application.id };
  });
}
