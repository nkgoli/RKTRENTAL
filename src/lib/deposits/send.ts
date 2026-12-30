import { createHash } from 'node:crypto';
import { Prisma, type DepositReturn, type PrismaClient } from '@prisma/client';
import type { Person } from '@/lib/auth/person';
import { db } from '@/lib/db/client';
import {
  centsToDecimal,
  chargeData,
  isFromDeposit,
  keptRef,
  settledRef,
  startOfUtcDay,
  toCents,
} from '@/lib/ledger/core';
import { formatMoney } from '@/lib/ledger/statement';
import { lock, lockLedger, ONE_AT_A_TIME } from '@/lib/ledger/store';
import { recordLeaseEvents } from '@/lib/leases/events';
import { loadStay } from '@/lib/leases/tenancy';
import { newId } from '@/lib/new-id';
import { formatDate } from '@/lib/properties/format';
import { todayIn } from '@/lib/reader-day';
import { getStorage } from '@/lib/storage/config';
import { removeStored } from '@/lib/storage/remove';
import type { StorageAdapter } from '@/lib/storage/types';
import { DepositError, settlementOf, type Sending, type Statement } from './core';
import { letterOf } from './letter';
import {
  GONE,
  ledgerOf,
  openDraft,
  readStatement,
  sendProblem,
  type Deposit,
  type ReadStatement,
} from './store';

/**
 * Sending a statement settles the deposit. From then on nothing is held for these tenants: what goes
 * back is marked as given back, and what is kept has paid what they owed. All of it can be undone.
 */

type Options = { client?: PrismaClient; now?: Date };
type Files = Options & { storage?: Pick<StorageAdapter, 'put' | 'get' | 'delete'> };

const DAY_MS = 86_400_000;

function check(read: ReadStatement | null, seen: string): ReadStatement {
  if (!read) throw new DepositError(GONE);
  if (read.deposit.row?.sentAt) throw new DepositError('This statement was sent already.');
  const problem = sendProblem(read);
  if (problem) throw new DepositError(problem);
  if (read.seen !== seen)
    throw new DepositError('Something changed in the meantime. Look at it again.');
  return read;
}

/**
 * When the ledger says that it was: now, or at the end of an earlier day. Never before money that came
 * in or went back on its own: that wouldn't have been held any more.
 */
function momentOf({ leases }: Deposit, on: Date, now: Date): Date {
  const ownTimes = leases.flatMap(({ payments }) =>
    payments.flatMap(({ status, depositReturnId, paidAt, refundedAt }) =>
      depositReturnId
        ? []
        : status === 'REFUNDED'
          ? (refundedAt?.getTime() ?? [])
          : status === 'SUCCEEDED'
            ? (paidAt?.getTime() ?? [])
            : [],
    ),
  );
  const day = Math.min(now.getTime(), on.getTime() + DAY_MS - 1);
  return new Date(Math.max(day, ...ownTimes));
}

/**
 * Sends the statement that somebody has looked at (`seen`), and settles the deposit with it. One that
 * went out on an earlier day is written down with that day.
 */
export async function sendStatement(
  person: Person,
  leaseId: string,
  { seen, paid, sentOn = null }: { seen: string } & Pick<Sending, 'paid'> & Partial<Sending>,
  { client = db, now = new Date(), storage = getStorage() }: Files = {},
): Promise<{ returnId: string; statement: Statement }> {
  const { organizationId, side, name, zone } = person;
  if (side !== 'LANDLORD') throw new DepositError(GONE);
  const read = check(await readStatement(client, organizationId, leaseId, now), seen);
  if (read.statement.back && !paid) throw new DepositError('Say how you pay it back.');
  const today = startOfUtcDay(now);
  /** The date it is for whoever sends it. */
  const theirs = new Date(todayIn(zone, now));
  const earlier = sentOn && new Date(sentOn) < theirs ? new Date(sentOn) : null;
  const first = read.deposit.leases[0].startDate;
  const early = 'This is before they moved in.';
  if (earlier && earlier < first) throw new DepositError(early, 'sentOn');
  if (paid && new Date(paid.on) < first) throw new DepositError(early, 'date');
  const statement: Statement = { ...read.statement, paid: read.statement.back ? paid : null };
  const letter = await letterOf(
    client,
    organizationId,
    { statement, deposit: read.deposit },
    { now, storage, sentOn: earlier, zone },
  );
  const storageKey = `org/${organizationId}/deposits/${newId()}.pdf`;
  await storage.put(storageKey, letter, 'application/pdf');
  try {
    const returnId = await client.$transaction(async (tx) => {
      for (const { id } of read.deposit.leases) await lockLedger(tx, organizationId, id);
      const payments = read.deposit.leases.flatMap((lease) => lease.payments);
      for (const { id } of payments.toSorted((a, b) => (a.id < b.id ? -1 : 1)))
        await lock(tx, `payment:${id}`);
      const { id } = await openDraft(tx, person, leaseId, now);
      // Nothing can change any more, but something may have since they looked.
      const { deposit } = check(await readStatement(tx, organizationId, leaseId, now), seen);
      const settledOn = statement.paid ? new Date(statement.paid.on) : (earlier ?? today);
      await settleLedger(tx, organizationId, id, deposit, {
        settledOn,
        at: momentOf(deposit, settledOn, now),
        now,
      });
      const { last } = deposit;
      const document = await tx.document.create({
        data: {
          organizationId,
          leaseId: last.id,
          kind: 'NOTICE',
          name: `Deposit statement ${formatDate(earlier ?? theirs)}.pdf`,
          storageKey,
          mimeType: 'application/pdf',
          sizeBytes: BigInt(letter.byteLength),
          contentSha256: createHash('sha256').update(letter).digest('hex'),
          createdAt: now,
        },
      });
      await tx.depositReturn.update({
        where: { id },
        data: {
          sentAt: now,
          sentBy: name,
          sentOn: earlier,
          settledOn,
          statement: statement as unknown as Prisma.InputJsonValue,
          letterId: document.id,
          paidWith: statement.paid?.with ?? null,
          checkNumber: statement.paid?.checkNumber ?? null,
        },
      });
      await recordLeaseEvents(tx, organizationId, last.id, [
        {
          kind: 'NOTE',
          area: 'MONEY',
          actorName: name,
          message: [
            `Deposit statement sent${earlier ? ` ${formatDate(earlier)}` : ''}`,
            statement.short
              ? `${formatMoney(statement.short)} still owed`
              : `${formatMoney(statement.back)} returned`,
          ].join(' · '),
        },
      ]);
      return id;
    }, ONE_AT_A_TIME);
    return { returnId, statement };
  } catch (error) {
    await removeStored([storageKey], (key) => storage.delete(key));
    throw error;
  }
}

/** Makes the ledger say what the statement does. */
async function settleLedger(
  tx: Prisma.TransactionClient,
  organizationId: string,
  returnId: string,
  { leases, last, extra, row }: Deposit,
  { settledOn, at, now }: { settledOn: Date; at: Date; now: Date },
): Promise<void> {
  const { whole, parts, kept } = settlementOf(leases.map(ledgerOf), extra, now);
  const mark = { depositReturnId: returnId };
  const held = { organizationId, status: 'SUCCEEDED', depositReturnId: null } as const;
  const back = { status: 'REFUNDED', refundedAt: at, ...mark } as const;
  const { count } = await tx.payment.updateMany({
    where: { ...held, id: { in: whole } },
    data: back,
  });
  if (count !== whole.length) throw new Error('A payment changed while its deposit was settled');
  for (const { paymentId, cents } of parts) {
    const payment = await tx.payment.findFirstOrThrow({ where: { ...held, id: paymentId } });
    await tx.payment.update({
      where: { id: paymentId },
      data: { amount: centsToDecimal(toCents(payment.amount) - cents) },
    });
    const { leaseId, paidAt, paidWith, checkNumber } = payment;
    await tx.payment.create({
      data: {
        ...{ organizationId, leaseId, paidAt, paidWith, checkNumber, ...back },
        amount: centsToDecimal(cents),
        providerReference: settledRef(paymentId, returnId),
        createdAt: now,
      },
    });
  }
  for (const { leaseId, cents } of kept)
    await tx.payment.create({
      data: {
        ...{ organizationId, leaseId, paidAt: at, ...mark },
        amount: centsToDecimal(cents),
        status: 'SUCCEEDED',
        providerReference: keptRef(returnId, leaseId),
        createdAt: now,
      },
    });
  await tx.charge.updateMany({
    where: {
      organizationId,
      leaseId: { in: leases.map(({ id }) => id) },
      kind: 'DEPOSIT',
      depositReturnId: null,
    },
    data: mark,
  });
  await tx.charge.createMany({
    data: (row?.deductions ?? []).map(({ what, amount }) => ({
      ...chargeData(organizationId, {
        leaseId: last.id,
        kind: 'OTHER',
        amountCents: toCents(amount),
        dueDate: settledOn,
        description: what,
      }),
      ...mark,
      createdAt: now,
    })),
  });
}

/** Takes a statement back that was sent, with all it said on the ledger. The letter stays in the files. */
export async function reopenStatement(
  person: Person,
  leaseId: string,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  const { organizationId, side, name } = person;
  if (side !== 'LANDLORD') throw new DepositError(GONE);
  await client.$transaction(async (tx) => {
    const stay = await loadStay(tx, organizationId, leaseId);
    for (const { id } of stay) await lockLedger(tx, organizationId, id);
    if (stay.length) await lock(tx, `deposit:${stay[0].id}`);
    const read = await readStatement(tx, organizationId, leaseId, now);
    if (!read?.deposit.row?.sentAt) throw new DepositError(GONE);
    const { last, row } = read.deposit;
    await tx.$queryRaw`SELECT 1 FROM "DepositReturn" WHERE "id" = ${row!.id} FOR UPDATE`;
    // What came after it began with nothing held.
    const after = stay.slice(stay.findIndex(({ id }) => id === last.id) + 1).map(({ id }) => id);
    const later = await tx.depositReturn.findMany({
      where: { organizationId, leaseId: { in: after } },
    });
    if (later.some(({ sentAt }) => sentAt))
      throw new DepositError('Reopen the statement of their next lease first.');
    const mine = { organizationId, depositReturnId: row!.id };
    const payments = await tx.payment.findMany({ where: mine, orderBy: { id: 'asc' } });
    const again = { status: 'SUCCEEDED', refundedAt: null, depositReturnId: null } as const;
    for (const payment of payments) {
      const { id, amount, status, providerReference } = payment;
      const drop = () => tx.payment.delete({ where: { id } });
      if (!isFromDeposit({ providerReference }))
        await tx.payment.update({ where: { id }, data: again });
      else if (status === 'SUCCEEDED') await drop();
      else {
        // Back into the payment it came from, unless that has gone back itself in the meantime.
        const from = providerReference!.split(':')[1];
        await lock(tx, `payment:${from}`);
        const { count } = await tx.payment.updateMany({
          where: { id: from, organizationId, status: 'SUCCEEDED' },
          data: { amount: { increment: amount } },
        });
        if (count) await drop();
        else await tx.payment.update({ where: { id }, data: again });
      }
    }
    await tx.charge.deleteMany({ where: { ...mine, kind: { not: 'DEPOSIT' } } });
    await tx.charge.updateMany({ where: mine, data: { depositReturnId: null } });
    const next = after.flatMap((id) => later.find(({ leaseId }) => leaseId === id) ?? []).at(-1);
    if (next) await join(tx, organizationId, row!, next);
    else
      await tx.depositReturn.update({
        where: { id: row!.id },
        data: {
          ...{ sentAt: null, sentBy: null, sentOn: null, settledOn: null, letterId: null },
          ...{ statement: Prisma.DbNull, paidWith: null, checkNumber: null },
        },
      });
    await recordLeaseEvents(tx, organizationId, last.id, [
      { kind: 'NOTE', area: 'MONEY', actorName: name, message: 'Deposit statement reopened' },
    ]);
  }, ONE_AT_A_TIME);
}

type Money = { toString(): string } | null;
/** Two amounts that somebody typed. Without any there is none. */
const both = (one: Money, other: Money) =>
  one || other ? centsToDecimal(toCents(one ?? '0') + toCents(other ?? '0')) : null;

/**
 * They went on with another lease, and somebody has begun with its statement. The one that is taken
 * back becomes a part of it: all of the money is held for the same people again.
 */
async function join(
  tx: Prisma.TransactionClient,
  organizationId: string,
  from: DepositReturn,
  into: DepositReturn,
): Promise<void> {
  await tx.depositDeduction.updateMany({
    where: { organizationId, returnId: from.id },
    data: { returnId: into.id },
  });
  const { sendTo, sendToBy, sendToOn } = into.sendTo ? into : from;
  await tx.depositReturn.update({
    where: { id: into.id },
    data: {
      held: both(from.held, into.held),
      interest: both(from.interest, into.interest),
      note: [from.note, into.note].filter(Boolean).join('\n') || null,
      replyTo: into.replyTo ?? from.replyTo,
      ...{ sendTo, sendToBy, sendToOn },
    },
  });
  await tx.depositReturn.delete({ where: { id: from.id } });
}

/** The statement as a letter before it is sent. */
export async function previewLetter(
  { organizationId, side, zone }: Person,
  leaseId: string,
  {
    client = db,
    now = new Date(),
    storage = getStorage(),
  }: Options & { storage?: Pick<StorageAdapter, 'get'> } = {},
): Promise<{ name: string; body: Uint8Array } | null> {
  if (side !== 'LANDLORD') return null;
  const read = await readStatement(client, organizationId, leaseId, now);
  if (!read || read.deposit.row?.sentAt) return null;
  return {
    name: `Deposit statement ${todayIn(zone, now)}.pdf`,
    body: await letterOf(client, organizationId, read, { now, storage, zone }),
  };
}
