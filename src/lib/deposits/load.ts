import type { DepositReturn, PrismaClient } from '@prisma/client';
import type { Person } from '@/lib/auth/person';
import { db } from '@/lib/db/client';
import { homeName } from '@/lib/homes/plan';
import type { Cents } from '@/lib/ledger/core';
import { mailStatus } from '@/lib/mail/status';
import type { NoticeTenant } from '@/lib/notifications/notices';
import { dayIn, todayIn } from '@/lib/reader-day';
import { isoDay, type DepositLine, type Statement } from './core';
import { demandOf } from './law';
import { reachedBy, readersOf, statementKey, statementTenants, type Reached } from './readers';
import {
  deadlineOf,
  mayTell,
  readDeposits,
  readStatement,
  sendProblem,
  timeFor,
  usualDeadline,
  type Deposit,
} from './store';

/** A deposit statement for the pages that show it. */

type Options = { client?: PrismaClient; now?: Date };
/** Where whoever reads is. */
type Reads = Options & { zone?: string };
export type Filed = { id: string; name: string };

export type DepositView = {
  /** The lease whose page this is. */
  leaseId: string;
  /** As it would be sent now, or as it was. */
  statement: Statement;
  /** Of each deduction: its receipts, and the room of the report that it is for. */
  about: Record<string, { files: Filed[]; roomId: string | null }>;
  /** What there is to choose from: the rooms of their move-out report. */
  rooms: { id: string; name: string }[];
  /** Stands for all that somebody saw of it. */
  seen: string;
  over: boolean;
  /** By when it has to be back. Null until it is known when they leave. */
  due: {
    /** The landlord's own day, or the usual one. Null where there is neither. */
    on: string | null;
    past: boolean;
    /** The day that their lease or the law gives, and how long that is after they left. */
    usual: { on: string; within: string } | null;
  } | null;
  /** The ledger knows of no deposit, so what is held is typed in. */
  typed: boolean;
  interestCents: Cents;
  /** Who said where the letter should go. */
  told: { by: string; on: string } | null;
  /** Whom an email goes to, or went to. */
  byEmail: Reached['byEmail'];
  /** One that was sent can be emailed to somebody now. */
  canEmail: boolean;
  /** Who needs the letter itself, and how it has to reach them. */
  letter: { how: string; to: string[] } | null;
  /** Why it can't be sent. */
  problem: string | null;
  sent: (SentOn & { by: string; letter: string | null }) | null;
};

/** When a statement was sent, and the day it went out where it was only written down then. */
export type SentOn = { on: string; day: string | null };
const sentOnOf = ({ sentAt, sentOn }: { sentAt: Date; sentOn: Date | null }): SentOn => ({
  on: sentAt.toISOString(),
  day: sentOn && isoDay(sentOn),
});

const aboutOf = ({ row }: Deposit): DepositView['about'] =>
  Object.fromEntries(
    (row?.deductions ?? []).map(({ id, files, room }) => [
      id,
      { files: files.map((file) => ({ id: file.id, name: file.name })), roomId: room?.id ?? null },
    ]),
  );

function plannedFor(readers: NoticeTenant[], email: boolean): Reached {
  const { byEmail, onPaper } = readersOf(email ? readers : []);
  return {
    byEmail: byEmail.map(({ name }) => ({ name, problem: null })),
    onPaper: email ? onPaper : readers.map(({ name }) => name),
  };
}

/** A statement as the landlord works on it. Null for a lease that nobody lived under. */
export async function loadDeposit(
  { organizationId, side, zone }: Person,
  leaseId: string,
  {
    client = db,
    now = new Date(),
    /** Emails can be sent. */
    email = true,
  }: Options & { email?: boolean } = {},
): Promise<DepositView | null> {
  if (side !== 'LANDLORD') return null;
  const read = await readStatement(client, organizationId, leaseId, now);
  if (!read) return null;
  const { deposit, within, seen } = read;
  const { row, last, leases, over, account, extra } = deposit;
  const sent = row?.sentAt ? { ...row, sentAt: row.sentAt } : null;
  const statement = sent ? (sent.statement as unknown as Statement) : read.statement;
  const [rooms, tenants, mails] = await Promise.all([
    client.conditionRoom.findMany({
      where: {
        organizationId,
        report: { at: 'MOVE_OUT', leaseId: { in: leases.map(({ id }) => id) } },
      },
      orderBy: [{ position: 'asc' }, { createdAt: 'asc' }],
      select: { id: true, name: true },
    }),
    client.leaseTenant.findMany({ where: { leaseId: last.id }, ...statementTenants }),
    sent
      ? client.emailDelivery.findMany({
          where: { organizationId, eventKey: { startsWith: statementKey(sent.id, sent.sentAt) } },
          orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
        })
      : [],
  ]);
  const readers = tenants.map(({ tenant }) => tenant);
  const { byEmail, onPaper } = sent
    ? reachedBy(
        readers,
        mails.map((mail) => ({ recipient: mail.recipient, mail: mailStatus(mail) })),
      )
    : plannedFor(readers, email);
  // Where some of it is kept, a state can want everybody to get it in one way.
  const how = statement.kept > 0 && demandOf(last.unit.property.state).send;
  const due = deadlineOf(deposit, within);
  const usual = usualDeadline(deposit, within);
  return {
    leaseId,
    statement,
    about: aboutOf(deposit),
    rooms,
    seen,
    over,
    due: deposit.day && {
      on: due && isoDay(due),
      past: due !== null && isoDay(due) < todayIn(zone, now),
      usual: usual && { on: isoDay(usual), within: timeFor(deposit, within)! },
    },
    typed: account.typed,
    interestCents: extra.interestCents,
    told:
      row?.sendToBy && row.sendToOn ? { by: row.sendToBy, on: row.sendToOn.toISOString() } : null,
    byEmail,
    canEmail: sent !== null && email && readersOf(readers).byEmail.length > 0,
    // One that went out before it was written down here is with them already.
    letter: sent?.sentOn
      ? null
      : how
        ? { how, to: readers.map(({ name }) => name) }
        : onPaper.length
          ? { how: 'By mail', to: onPaper }
          : null,
    problem: sent ? null : sendProblem(read),
    sent: sent && { ...sentOnOf(sent), by: sent.sentBy ?? '', letter: sent.letterId },
  };
}

export type TenantDeposit = {
  leaseId: string;
  home: string;
  /** What they were sent, with the receipts of each deduction. */
  sent:
    | (SentOn & { statement: Statement; files: Record<string, Filed[]>; letter: string | null })
    | null;
  /** Where the letter and the money should go, for as long as they can say so. */
  address: string | null;
};

/** What the tenants see of it: nothing before it is sent, besides what they said themselves. */
export async function loadTenantDeposit(
  { organizationId, side, id }: Person,
  leaseId: string,
  { client = db, now = new Date() }: Options = {},
): Promise<TenantDeposit | null> {
  if (side !== 'TENANT') return null;
  const deposit = (await readDeposits(client, organizationId, [leaseId], now)).get(leaseId);
  if (!deposit) return null;
  const { row, last } = deposit;
  const address = row?.sendTo ?? null;
  if (!row?.sentAt)
    return mayTell(deposit.leases, id, now)
      ? { leaseId, home: homeName(last.unit), sent: null, address }
      : null;
  if (!last.tenants.some(({ tenantId }) => tenantId === id)) return null;
  const { sentAt, sentOn } = row;
  const statement = row.statement as unknown as Statement;
  const about = aboutOf(deposit);
  return {
    leaseId,
    home: statement.home,
    sent: {
      ...sentOnOf({ sentAt, sentOn }),
      statement,
      files: Object.fromEntries(Object.entries(about).map(([key, { files }]) => [key, files])),
      letter: row.letterId,
    },
    address,
  };
}

// ------------------------------------------------------------------------------------------ lines

function sentLine(
  leaseId: string,
  { statement: sent, sentAt, sentOn }: Pick<DepositReturn, 'statement' | 'sentAt' | 'sentOn'>,
  zone: string | undefined,
): DepositLine {
  const { tenants, until, back, short } = sent as unknown as Statement;
  const on = sentOn ? isoDay(sentOn) : dayIn(zone, sentAt!);
  return { leaseId, who: tenants, left: until, due: null, cents: back, short, sent: on };
}

function openLine(deposit: Deposit, within: string | null): DepositLine {
  const { last, day, account } = deposit;
  const due = deadlineOf(deposit, within);
  return {
    leaseId: last.id,
    who: last.tenants.map(({ tenant }) => tenant.name),
    left: day && isoDay(day),
    due: due && isoDay(due),
    cents: account.inHand,
    short: 0,
    sent: null,
  };
}

const DAY_MS = 86_400_000;
/** For so long one that was sent is still worth a line. */
const SENT_LATELY = 60;

/** The deposits that wait to go back, and those that went back lately, by the home they were for. */
export async function depositLines(
  organizationId: string,
  unitIds: string[],
  { client = db, now = new Date(), zone }: Reads = {},
): Promise<Map<string, DepositLine[]>> {
  const lately = { gte: new Date(now.getTime() - SENT_LATELY * DAY_MS) };
  const rows = await client.depositReturn.findMany({
    where: {
      organizationId,
      lease: { unitId: { in: unitIds } },
      OR: [{ sentAt: null }, { sentAt: lately, sentOn: null }, { sentOn: lately }],
    },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    select: {
      leaseId: true,
      within: true,
      sentAt: true,
      sentOn: true,
      statement: true,
      lease: { select: { unitId: true } },
    },
  });
  const open = rows.flatMap(({ leaseId, sentAt }) => (sentAt ? [] : leaseId));
  const deposits = open.length
    ? await readDeposits(client, organizationId, open, now)
    : new Map<string, Deposit>();
  const lines = rows.flatMap((row) => {
    const { leaseId, within } = row;
    const { unitId } = row.lease;
    if (row.sentAt) return { unitId, line: sentLine(leaseId, row, zone) };
    const deposit = deposits.get(leaseId);
    // Without any money in hand there is nothing to give back, however much is still owed.
    if (!deposit?.over || !deposit.account.inHand) return [];
    return { unitId, line: openLine(deposit, within) };
  });
  return new Map(
    [...Map.groupBy(lines, ({ unitId }) => unitId)].map(([unitId, all]) => [
      unitId,
      all.map(({ line }) => line),
    ]),
  );
}

/** The deposit of one lease for the landlord. Null where none is held and nobody has begun with it. */
export async function depositOf(
  organizationId: string,
  leaseId: string,
  { client = db, now = new Date(), zone }: Reads = {},
): Promise<(DepositLine & { recorded: boolean }) | null> {
  // With the text of the lease, which can give another time than the law.
  const read = await readStatement(client, organizationId, leaseId, now);
  if (!read) return null;
  const { row, account } = read.deposit;
  // Otherwise only the lease says how much it is.
  const recorded = !account.typed || row?.held != null;
  if (row?.sentAt) return { ...sentLine(leaseId, row, zone), recorded };
  if (!row && !account.inHand) return null;
  return { ...openLine(read.deposit, read.within), leaseId, recorded };
}
