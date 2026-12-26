import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { homeName } from '@/lib/homes/plan';
import { listText, longDate } from '@/lib/lease-create/format';
import { startOfUtcDay } from '@/lib/ledger/core';
import { formatMoney } from '@/lib/ledger/statement';
import { sendDueMails, type DueMail, type MailRun } from '@/lib/mail/batch';
import { mailChannel, type OpenChannel, type Sender } from '@/lib/mail/channel';
import { managersToTell } from '@/lib/mail/managers';
import { depositDueMail, depositMail } from '@/lib/mail/messages';
import { sendMail } from '@/lib/mail/send';
import { depositPath, howPaid, type Statement } from './core';
import { demandOf } from './law';
import { readersOf, statementKey, statementTenants } from './readers';
import { deadlineOf, readDeposits } from './store';

/** Emails about a deposit: to those who get the statement, and to the landlord while there is time. */

type Options = { client?: PrismaClient; now?: Date };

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

/** Sends a statement that is on the ledger to everybody it is for. Answers go to whoever sent it. */
export async function tellStatement(
  { organizationId, email }: Pick<Sender, 'organizationId' | 'email'>,
  returnId: string,
  channel: Pick<OpenChannel, 'origin' | 'transport'>,
  { client = db }: Options = {},
): Promise<void> {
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
  if (!row) return;
  const statement = row.statement as unknown as Statement;
  const { back, short, kept, paid, replyTo } = statement;
  const { words } = kept ? demandOf(row.lease.unit.property.state) : {};
  const { byEmail } = readersOf(row.lease.tenants.map(({ tenant }) => tenant));
  const about = {
    back: back ? formatMoney(back) : null,
    short: short ? formatMoney(short) : null,
    lines: linesOf(statement),
    paid: paid && `${howPaid(paid)}, ${longDate(new Date(paid.on))}`,
    words:
      words?.({ claim: formatMoney(kept), address: (replyTo ?? '').replaceAll('\n', ', ') }) ??
      null,
    path: depositPath('TENANT', row.leaseId),
    place: statement.home,
    from: row.organization.name,
  };
  for (const { name, email: recipient, login } of byEmail)
    try {
      await sendMail(
        {
          organizationId,
          kind: 'DEPOSIT',
          eventKey: statementKey(returnId, row.sentAt!),
          recipient,
          replyTo: email,
          content: depositMail({ ...about, name, origin: login ? channel.origin : null }),
        },
        { client, transport: channel.transport },
      );
    } catch (error) {
      // The others still get theirs, and the page says who didn't.
      console.error('The email about a deposit failed', error);
    }
}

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
      createdAt: { gte: new Date(now.getTime() - OPEN_DAYS * DAY_MS) },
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
      const managers = await managersToTell(organizationId, null, client);
      const mails = due.flatMap(({ id, leaseId, day, deposit }) =>
        managers.map((recipient): DueMail => ({
          kind: 'DEPOSIT',
          eventKey: `deposit-due:${id}`,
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
