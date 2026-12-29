import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { homeName } from '@/lib/homes/plan';
import { listText, longDate } from '@/lib/lease-create/format';
import { startOfUtcDay } from '@/lib/ledger/core';
import { formatMoney } from '@/lib/ledger/statement';
import { sendDueMails, type DueMail, type MailRun } from '@/lib/mail/batch';
import { mailChannel, type MailChannel, type OpenChannel, type Sender } from '@/lib/mail/channel';
import { depositDueMail, depositMail } from '@/lib/mail/messages';
import { MailPaceError, nextKey } from '@/lib/mail/pace';
import { sendMail } from '@/lib/mail/send';
import { mailProblem, mailStatus } from '@/lib/mail/status';
import { teamToTell } from '@/lib/mail/team';
import { DepositError, depositPath, howPaid, isoDay, type Statement } from './core';
import { demandOf } from './law';
import { readersOf, statementKey, statementTenants } from './readers';
import { deadlineOf, GONE, readDeposits, type Deposit } from './store';

/** Emails about a deposit: to those who get the statement, and to the landlord while there is time. */

type Options = { client?: PrismaClient; now?: Date };

export type StatementMails = {
  /** Names of those an email went to. */
  sent: string[];
  /** The sandbox keeps emails instead of sending them. */
  test: boolean;
  /** What went wrong, or why somebody got none. */
  problems: string[];
};

const taken = (cents: number) => `−${formatMoney(cents)}`;
/** What was held and what came off it, as the statement has it. */
const linesOf = ({ held, unpaid, deductions }: Statement) => [
  ...held.map(({ name, cents }) => ({
    label: name,
    value: cents < 0 ? taken(-cents) : formatMoney(cents),
  })),
  ...unpaid.map(({ name, cents }) => ({ label: name, value: taken(cents) })),
  ...deductions.map(({ what, room, cents }) => ({
    label: room ? `${what} (${room})` : what,
    value: taken(cents),
  })),
];

/**
 * Sends a statement that is on the ledger to everybody it is for, or sends it once more (`again`).
 * Answers go to whoever sent it.
 */
export async function tellStatement(
  { organizationId, email }: Pick<Sender, 'organizationId' | 'email'>,
  returnId: string,
  { origin, transport }: Pick<OpenChannel, 'origin' | 'transport'>,
  { client = db, now = new Date(), again = false }: Options & { again?: boolean } = {},
): Promise<StatementMails> {
  const mails: StatementMails = { sent: [], test: transport.name === 'mock', problems: [] };
  const row = await client.depositReturn.findFirst({
    where: { id: returnId, organizationId, sentAt: { not: null } },
    select: {
      leaseId: true,
      sentAt: true,
      statement: true,
      organization: { select: { name: true } },
      lease: {
        select: {
          unit: { select: { property: { select: { state: true } } } },
          tenants: statementTenants,
        },
      },
    },
  });
  // Somebody has reopened it in the meantime.
  if (!row) return mails;
  const statement = row.statement as unknown as Statement;
  const { back, short, kept, paid, replyTo, note } = statement;
  const { words } = kept ? demandOf(row.lease.unit.property.state) : {};
  const { byEmail } = readersOf(row.lease.tenants.map(({ tenant }) => tenant));
  const about = {
    back: back ? formatMoney(back) : null,
    short: short ? formatMoney(short) : null,
    lines: linesOf(statement),
    paid: paid && `${howPaid(paid)}, ${longDate(new Date(paid.on))}`,
    said: note ?? null,
    words:
      words?.({ claim: formatMoney(kept), address: (replyTo ?? '').replaceAll('\n', ', ') }) ??
      null,
    path: depositPath('TENANT', row.leaseId),
    place: statement.home,
    from: row.organization.name,
  };
  const key = statementKey(returnId, row.sentAt!);
  for (const { name, email: recipient, login } of byEmail)
    try {
      const eventKey = again
        ? await nextKey(client, organizationId, key, recipient, now.getTime())
        : key;
      const content = depositMail({ ...about, name, origin: login ? origin : null });
      const mail = await sendMail(
        { organizationId, kind: 'DEPOSIT', eventKey, recipient, replyTo: email, content },
        { client, transport },
      );
      const problem = mailProblem(mailStatus(mail), name);
      if (problem) mails.problems.push(problem);
      else mails.sent.push(name);
    } catch (error) {
      // The others still get theirs, and the page says who didn't.
      const often = error instanceof MailPaceError;
      if (!often) console.error('The email about a deposit failed', error);
      mails.problems.push(often ? error.message : `The email to ${name} could not be sent.`);
    }
  return mails;
}

/** Emails the statement of a lease that was sent before, also to those who had none so far. */
export async function emailStatement(
  sender: Pick<Sender, 'organizationId' | 'email'>,
  leaseId: string,
  channel: MailChannel,
  { client = db, now = new Date() }: Options = {},
): Promise<StatementMails> {
  const deposits = await readDeposits(client, sender.organizationId, [leaseId], now);
  const row = deposits.get(leaseId)?.row;
  if (!row?.sentAt) throw new DepositError(GONE);
  if (channel.mode === 'off') throw new DepositError(channel.reason);
  return tellStatement(sender, row.id, channel, { client, now, again: true });
}

const isByHand = ({ row }: Deposit, day: Date) => row?.dueOn?.getTime() === day.getTime();

const DAY_MS = 86_400_000;
/** So long before the last day the landlord hears of it. */
const REMIND_DAYS = 7;
/** No law gives more time than this. */
const OPEN_DAYS = 120;

/** Reminds landlords, or one of them, of deposits that have to be back within a week, once each. */
export async function remindOfDeposits({
  organizationId: only,
  client = db,
  env = process.env,
  now = new Date(),
}: Options & {
  organizationId?: string;
  env?: Record<string, string | undefined>;
} = {}): Promise<MailRun> {
  const all: MailRun = { considered: 0, sent: 0 };
  const open = await client.depositReturn.findMany({
    where: {
      organizationId: only,
      sentAt: null,
      remindedAt: null,
      OR: [
        { createdAt: { gte: new Date(now.getTime() - OPEN_DAYS * DAY_MS) } },
        { dueOn: { gte: startOfUtcDay(now) } },
      ],
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: { id: true, organizationId: true, leaseId: true, within: true },
  });
  const today = startOfUtcDay(now).getTime();
  for (const [organizationId, rows] of Map.groupBy(open, (row) => row.organizationId))
    try {
      const deposits = await readDeposits(
        client,
        organizationId,
        rows.map(({ leaseId }) => leaseId),
        now,
      );
      const due = rows.flatMap(({ id, leaseId, within }) => {
        const deposit = deposits.get(leaseId);
        const day = deposit?.over && deposit.account.inHand > 0 && deadlineOf(deposit, within);
        if (!day || day.getTime() < today || day.getTime() > today + REMIND_DAYS * DAY_MS)
          return [];
        return [{ id, leaseId, day, deposit: deposit! }];
      });
      if (!due.length) continue;
      const channel = await mailChannel(
        organizationId,
        // Only a sandbox without an address of its own uses this one.
        `http://localhost:${env.PORT || 3000}`,
        { client, env },
      );
      if (channel.mode === 'off') continue;
      const team = await teamToTell(organizationId, ['MONEY'], null, client);
      const mails = due.flatMap(({ id, leaseId, day, deposit }) =>
        team.map((recipient): DueMail => ({
          kind: 'DEPOSIT',
          // Another day is news again.
          eventKey: `deposit-due:${id}${isByHand(deposit, day) ? `:${isoDay(day)}` : ''}`,
          recipient,
          content: () =>
            depositDueMail({
              tenants: listText(deposit.last.tenants.map(({ tenant }) => tenant.name)),
              held: formatMoney(deposit.account.inHand),
              due: day,
              path: depositPath('LANDLORD', leaseId),
              name: '',
              place: homeName(deposit.last.unit),
              origin: channel.origin,
              from: 'RocketRental',
            }),
        })),
      );
      const run = await sendDueMails(organizationId, channel, mails, client);
      const { considered, sent, stopped } = run;
      all.considered += considered;
      all.sent += sent;
      if (stopped) all.stopped = stopped;
      // What didn't get out is tried again an hour later. A sandbox only keeps them.
      if (channel.mode === 'live' && sent === considered)
        await client.depositReturn.updateMany({
          where: { id: { in: due.map(({ id }) => id) } },
          data: { remindedAt: now },
        });
    } catch (error) {
      // One landlord's trouble is not another's.
      console.error('Deposit reminders failed', error);
    }
  return all;
}
