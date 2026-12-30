import { Prisma, type PrismaClient } from '@prisma/client';
import { invitedHome } from '@/lib/applications/invitations';
import { db } from '@/lib/db/client';
import { toCents } from '@/lib/ledger/core';
import { reportFacts, rulesOf } from '@/lib/leasing/applicants';
import { leftOver } from '@/lib/leasing/left';
import type { OfferMails } from '@/lib/leasing/offers';
import { shortOf } from '@/lib/leasing/steps';
import type { MailChannel, Sender } from '@/lib/mail/channel';
import { sendMail } from '@/lib/mail/send';
import { mailProblem, mailStatus, type MailStatus } from '@/lib/mail/status';
import { validEmail } from '@/lib/notifications/reminder-content';
import { dayIn } from '@/lib/reader-day';
import { recordDecision } from './decision-audit';
import {
  completed,
  declineMail,
  type Company,
  type DeclineData,
  type DeclineProblems,
  type Letter,
  type Scale,
} from './letter';
import { OPEN, OUT } from './policy';
import { ScreeningError } from './review';

/** Declining applicants, and the letter each of them gets about it. */

type Options = { client?: PrismaClient; now?: Date };
type Client = PrismaClient | Prisma.TransactionClient;

/** Somebody about to be declined. */
export type Declining = {
  id: string;
  email: string | null;
  /** What it would say now. */
  letter: Letter;
  /** Only the landlord knows who made their report. */
  asks: boolean;
};

const about = {
  id: true,
  status: true,
  applicantName: true,
  applicantEmail: true,
  promotedTenantId: true,
  monthlyIncome: true,
  appliedAt: true,
  organization: { select: { name: true } },
  invitation: { select: { createdBy: true } },
  // Those who move in together pay the rent together.
  applicationGroup: {
    select: {
      applications: { where: { status: { notIn: OUT } }, select: { monthlyIncome: true } },
    },
  },
  reports: {
    where: { status: 'complete' },
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { summary: true, completedAt: true, createdAt: true },
  },
  unit: {
    include: {
      property: true,
      listing: { select: { showsAddress: true } },
      leases: {
        where: { status: 'ACTIVE' },
        select: {
          status: true,
          eSignStatus: true,
          startDate: true,
          signedAt: true,
          createdAt: true,
          tenants: { select: { tenant: { select: { id: true, name: true, email: true } } } },
        },
      },
    },
  },
} satisfies Prisma.ApplicationSelect;

/** The app knows these by itself. */
const MEASURED = ['income', 'credit', 'background', 'evictions'] as const;
export const letterOf = (kept: Prisma.JsonValue) => kept as Letter | null;

/** What a report says about itself, where a provider made it. */
const madeBy = (summary: Prisma.JsonValue | undefined) =>
  (summary ?? {}) as { company?: Company; score?: Scale };

/** Who made the reports of a landlord, and what their scores can be between: as they said last. */
async function lastSaid(organizationId: string, client: Client) {
  const last = async (path: string[]) => {
    const said = await client.application.findFirst({
      where: { organizationId, declineLetter: { path, not: Prisma.AnyNull } },
      orderBy: { decidedAt: 'desc' },
      select: { declineLetter: true },
    });
    return said && letterOf(said.declineLetter);
  };
  const [named, scored] = [await last(['company', 'name']), await last(['score', 'low'])];
  const { low, high } = scored?.score ?? { low: 300, high: 850 };
  return { company: named?.company ?? null, low, high };
}

/** A letter to each of these that nobody has decided on, as far as the app can write it. */
export async function declining(
  organizationId: string,
  ids: string[],
  { client = db, now = new Date(), zone }: { client?: Client; now?: Date; zone?: string } = {},
): Promise<Declining[]> {
  const rows = await client.application.findMany({
    where: { organizationId, id: { in: ids }, status: { in: OPEN } },
    select: about,
    orderBy: [{ appliedAt: 'asc' }, { id: 'asc' }],
  });
  if (!rows.length) throw new ScreeningError('This application has been decided already.');
  const rules = await rulesOf(organizationId, client);
  const last = await lastSaid(organizationId, client);
  return rows.map((row) => {
    const { unit, reports, invitation, applicationGroup } = row;
    const [report] = reports;
    const made = madeBy(report?.summary);
    const { credit, ...checks } = reportFacts(report?.summary);
    const incomes = (applicationGroup?.applications ?? [row]).flatMap(
      ({ monthlyIncome }) => monthlyIncome ?? [],
    );
    const incomeCents = incomes.length
      ? incomes.reduce((sum, income) => sum + toCents(income), 0)
      : null;
    const askCents = toCents(unit.listedRent ?? unit.marketRent ?? 0);
    const short = shortOf({ incomeCents, credit, ...checks }, askCents, rules);
    return {
      id: row.id,
      email: row.applicantEmail,
      asks: Boolean(report && !made.company),
      letter: {
        to: row.applicantName,
        home: invitedHome({ createdBy: invitation?.createdBy ?? '', unit }),
        state: unit.property.state,
        from: row.organization.name,
        reasons: leftOver([row], unit.leases, now)
          ? ['rented']
          : MEASURED.filter((reason) => short[reason]),
        other: '',
        short: {
          incomeTimes: short.income ? rules.incomeTimes : null,
          credit: short.credit ? rules.credit : null,
        },
        company: made.company ?? (report ? last.company : null),
        score:
          report && credit !== null
            ? {
                points: credit,
                on: dayIn(zone, report.completedAt ?? report.createdAt),
                ...{ low: last.low, high: last.high, factors: [] },
                ...made.score,
              }
            : null,
      },
    };
  });
}

/** One letter for each applicant, however often it is tried. */
export const letterKey = (applicationId: string) => `decline:${applicationId}`;

const letterMail = {
  ...{ id: true, recipient: true, status: true, sentAt: true, errorCode: true },
} satisfies Prisma.EmailDeliverySelect;
const hasLeft = (row: Prisma.EmailDeliveryGetPayload<{ select: typeof letterMail }>) =>
  mailStatus(row).state !== 'failed';

/** What became of somebody's letter. */
export async function letterTo(
  organizationId: string,
  { id, applicantEmail }: { id: string; applicantEmail: string | null },
  client: Client = db,
): Promise<{
  /** The one to the address they have now. Null when none was ever emailed there. */
  mail: MailStatus | null;
  /** They know, whatever address it went to. */
  told: boolean;
}> {
  const rows = await client.emailDelivery.findMany({
    where: { organizationId, eventKey: letterKey(id) },
    select: letterMail,
  });
  const address = applicantEmail?.trim().toLowerCase();
  const mail = rows.find(({ recipient }) => recipient === address);
  return { mail: mail ? mailStatus(mail) : null, told: rows.some(hasLeft) };
}

/** A decision is taken back: what was emailed about it stays on record, and another letter can go out. */
export const setLetterAside = (
  tx: Prisma.TransactionClient,
  organizationId: string,
  applicationId: string,
) => tx.$executeRaw`
  UPDATE "EmailDelivery" SET "eventKey" = "eventKey" || ':' || "id"
  WHERE "organizationId" = ${organizationId} AND "eventKey" = ${letterKey(applicationId)}`;

/** Whether somebody was ever emailed that they were declined, also if that was taken back. */
export async function wasDeclined(
  organizationId: string,
  applicationId: string,
  client: Client = db,
): Promise<boolean> {
  const key = letterKey(applicationId);
  const rows = await client.emailDelivery.findMany({
    where: { organizationId, OR: [{ eventKey: key }, { eventKey: { startsWith: `${key}:` } }] },
    select: letterMail,
  });
  return rows.some(hasLeft);
}

type Addressed = Pick<Declining, 'id' | 'email' | 'letter'>;
/** Emails the letters. A decision stands either way, so a failure is no error. */
async function mail(
  { organizationId, email: replyTo }: Sender,
  addressed: Addressed[],
  channel: MailChannel,
  { client, again = false }: { client: PrismaClient; again?: boolean },
): Promise<OfferMails> {
  const mails: OfferMails = { sent: [], test: channel.mode === 'sandbox', problems: [] };
  if (!addressed.length) return mails;
  if (channel.mode === 'off') return { ...mails, problems: [channel.reason] };
  for (const { id, email, letter } of addressed) {
    const recipient = email?.trim().toLowerCase() ?? '';
    if (!validEmail(recipient)) {
      mails.problems.push(`${letter.to} has no email address.`);
      continue;
    }
    let status: MailStatus | null = null;
    try {
      status = mailStatus(
        await sendMail(
          {
            organizationId,
            eventKey: letterKey(id),
            kind: 'DECLINE',
            recipient,
            replyTo,
            content: declineMail(letter),
          },
          { client, transport: channel.transport, again },
        ),
      );
    } catch {
      console.warn('Letter to an applicant could not be sent');
    }
    const problem = mailProblem(status, letter.to);
    if (problem) mails.problems.push(problem);
    else mails.sent.push(letter.to);
  }
  return mails;
}

/** Declines applicants for the reasons that were chosen, and emails each their letter if wanted. */
export async function decline(
  sender: Sender,
  ids: string[],
  data: DeclineData,
  channel: MailChannel,
  { client = db, now = new Date() }: Options = {},
): Promise<{ mails: OfferMails } | { problems: DeclineProblems }> {
  const { organizationId, subjectId: actorId } = sender;
  const done = await client.$transaction(async (tx) => {
    // Nobody is declined while somebody else chooses them.
    await tx.$queryRaw`
      SELECT "id" FROM "Application"
      WHERE "organizationId" = ${organizationId} AND "id" = ANY(${ids}) ORDER BY "id" FOR UPDATE`;
    const addressed: Addressed[] = [];
    const people = await declining(organizationId, ids, { client: tx, now });
    // Only a home that is gone is the same reason for all of them.
    if (people.length > 1 && data.getAll('reason').some((reason) => reason !== 'rented'))
      return { problems: { reasons: 'Decline them one at a time.' } };
    for (const { id, email, letter: draft, asks } of people) {
      const answer = completed(draft, data, { asks, now });
      if ('problems' in answer) return answer;
      addressed.push({ id, email, letter: answer.letter });
    }
    for (const { id: applicationId, letter } of addressed)
      await recordDecision(
        {
          applicationId,
          organizationId,
          actorId,
          decision: 'DECLINED',
          reason: letter.reasons.join(', '),
          letter,
        },
        tx,
        now,
      );
    return addressed;
  });
  if ('problems' in done) return done;
  return { mails: await mail(sender, data.get('email') ? done : [], channel, { client }) };
}

/** Sends the letter to somebody who was declined and hasn't got it yet. */
export async function sendLetter(
  sender: Sender,
  applicationId: string,
  channel: MailChannel,
  { client = db }: Pick<Options, 'client'> = {},
): Promise<OfferMails> {
  const row = await client.application.findFirst({
    where: { id: applicationId, organizationId: sender.organizationId, status: 'DECLINED' },
    select: { applicantEmail: true, declineLetter: true },
  });
  const letter = row && letterOf(row.declineLetter);
  if (!letter) throw new ScreeningError('There is no letter for this applicant.');
  const addressed = { id: applicationId, email: row.applicantEmail, letter };
  return mail(sender, [addressed], channel, { client, again: true });
}
