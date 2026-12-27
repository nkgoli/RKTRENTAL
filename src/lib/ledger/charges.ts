import { Prisma, type PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isOnStatement, ON_STATEMENT } from '@/lib/deposits/store';
import { agreementText } from '@/lib/leases/core';
import { recordLeaseEvents } from '@/lib/leases/events';
import { formatDate } from '@/lib/properties/format';
import { correctLateFees } from './automatic-fees';
import { keptComing } from './coming';
import { centsToDecimal, dueBy, isByHand, isLeaseRent, stampOf, type LedgerCharge } from './core';
import type { ChargeField, ChargeInput, NewChargeInput } from './payment-input';
import { CHARGE_KINDS, describeCharge, formatMoney, scheduledRent } from './statement';
import { homeLeases, lockLedger, rentSchedule, toLedgerCharge } from './store';

/**
 * Charges a manager adds, puts right or lets go. Of their own they can change everything. What a lease
 * charges is for what it says and due when it says, so of that it is the amount, and until when it can
 * be paid; also of rent that is still to come. The lease's activity keeps what they said.
 */

export class ChargeChangeError extends Error {
  constructor(
    message: string,
    /** Where it is said, unless it is about all of it. */
    readonly field?: ChargeField,
  ) {
    super(message);
  }
}

type Tx = Prisma.TransactionClient;
type Editor = { organizationId: string; name: string };
type Seen = {
  /** Everything the manager saw of it when they began. */
  was: string;
  reason: string | null;
};
type Options = { client?: PrismaClient; now?: Date };

const GONE = 'This charge has changed. Reload the page.';
const YEAR_MS = 366 * 86_400_000;

/** Rent to come has no row yet, and goes by the key that its charge is going to have. */
const leaseOfKey = (id: string) => /^(?:rent|prorated):([^:]+):/.exec(id)?.[1];

async function rentToCome(
  tx: Tx,
  where: Prisma.LeaseWhereInput,
  key: string,
  now: Date,
): Promise<LedgerCharge | undefined> {
  const lease = await tx.lease.findFirst({
    where,
    omit: agreementText,
    include: { charges: true, unit: { select: { leases: homeLeases } } },
  });
  if (!lease) return undefined;
  const planned = scheduledRent(rentSchedule(lease), lease.charges.map(toLedgerCharge), now);
  return planned.find(({ description }) => description === key);
}

/** The charge as it still is, with its ledger held back until the change is saved. */
async function openCharge(
  tx: Tx,
  organizationId: string,
  id: string,
  { was }: Seen,
  now: Date,
): Promise<LedgerCharge> {
  const ahead = leaseOfKey(id);
  const where = { organizationId, ...(ahead ? { leaseId: ahead, description: id } : { id }) };
  const leaseId = ahead ?? (await tx.charge.findFirst({ where }))?.leaseId;
  if (!leaseId) throw new ChargeChangeError(GONE);
  await lockLedger(tx, organizationId, leaseId);
  // Rent can have come due since they looked at it.
  const row = await tx.charge.findFirst({ where });
  const charge = row
    ? toLedgerCharge(row)
    : await rentToCome(tx, { id: leaseId, organizationId }, id, now);
  if (!charge || stampOf(charge) !== was) throw new ChargeChangeError(GONE);
  const isFixed =
    row?.depositReturnId ||
    (row && (await isOnStatement(tx, organizationId, leaseId, row.createdAt)));
  if (isFixed) throw new ChargeChangeError(ON_STATEMENT);
  return charge;
}

/** Of rent that has no charge yet the lease keeps it, until there is one. */
async function writeCharge(tx: Tx, was: LedgerCharge, now: LedgerCharge): Promise<void> {
  const { id, leaseId } = was;
  const before = was.originalCents ?? was.amountCents;
  const isOther = now.amountCents !== before;
  if (id)
    await tx.charge.update({
      where: { id },
      data: {
        kind: now.kind,
        description: now.description,
        dueDate: now.dueDate,
        payBy: now.payBy,
        amount: centsToDecimal(now.amountCents),
        originalAmount: isOther ? centsToDecimal(before) : null,
      },
    });
  if (!isLeaseRent(was)) return;
  const key = was.description!;
  const { comingRent } = await tx.lease.findUniqueOrThrow({
    where: { id: leaseId },
    select: { comingRent: true },
  });
  const kept = keptComing(comingRent, key, {
    cents: !id && isOther ? now.amountCents : null,
    payBy: (!id && now.payBy) || null,
  });
  await tx.lease.update({
    where: { id: leaseId },
    data: { comingRent: kept ?? Prisma.DbNull },
  });
}

const note = (
  tx: Tx,
  { organizationId, name }: Editor,
  { leaseId }: Pick<LedgerCharge, 'leaseId'>,
  message: string,
) =>
  recordLeaseEvents(tx, organizationId, leaseId, [
    { kind: 'NOTE', area: 'MONEY', actorName: name, message },
  ]);

/** Its parts in one line, each of them once. */
const line = (...parts: (string | null)[]) => [...new Set(parts.filter(Boolean))].join(' · ');
/** "$150.00 → $200.00", or nothing where it stays. */
const arrow = (from: string, to: string) => (from === to ? null : `${from} → ${to}`);
/** "Dec 1, 2026", or "Dec 1, 2026 → Dec 15, 2026" */
const days = (from: Date, to: Date) => {
  const [before, after] = [formatDate(from), formatDate(to)];
  return arrow(before, after) ?? after;
};

/** "December rent changed: $1,850.00 → $1,700.00 · Due Dec 1, 2026" */
function whatChanged(was: LedgerCharge, now: LedgerCharge, reason: string | null): string {
  const isWaived = now.amountCents === 0 && was.amountCents > 0;
  const [before, after] = [formatMoney(was.amountCents), formatMoney(now.amountCents)];
  const until = was.payBy ?? now.payBy;
  return `${describeCharge(was)} ${isWaived ? 'waived' : 'changed'}: ${line(
    isWaived ? before : arrow(before, after),
    arrow(describeCharge(was), describeCharge(now)),
    arrow(CHARGE_KINDS[was.kind], CHARGE_KINDS[now.kind]),
    until && was.payBy?.getTime() !== now.payBy?.getTime()
      ? `Pay by ${days(until, dueBy(now))}`
      : null,
    `Due ${days(was.dueDate, now.dueDate)}`,
    reason,
  )}`;
}

/** Refuses a day that gives nobody more time, or that can't be right. */
function moreTime({ dueDate }: LedgerCharge, payBy: Date | null): Date | null {
  if (!payBy || payBy.getTime() === dueDate.getTime()) return null;
  if (payBy < dueDate) throw new ChargeChangeError('This is before it is due.', 'payBy');
  // One digit off, like 2036 for 2026.
  if (payBy.getTime() > dueDate.getTime() + YEAR_MS)
    throw new ChargeChangeError('This is more than a year after it is due.', 'payBy');
  return payBy;
}

/**
 * Adds a charge to a lease, also to one that is over. The key stands for one opening of the form:
 * saved twice, it is one charge.
 */
export async function addCharge(
  editor: Editor,
  { leaseId, key }: { leaseId: string; key: string },
  { amountCents, ...own }: NewChargeInput,
  { client = db }: Pick<Options, 'client'> = {},
): Promise<void> {
  const { organizationId } = editor;
  await client.$transaction(async (tx) => {
    await lockLedger(tx, organizationId, leaseId);
    const lease = await tx.lease.findFirst({
      where: { id: leaseId, organizationId, status: { not: 'DRAFT' } },
      select: { id: true },
    });
    if (!lease) throw new ChargeChangeError('This lease has changed. Reload the page.');
    const charge: LedgerCharge = { id: key, leaseId, amountCents, ...own };
    const { count } = await tx.charge.createMany({
      data: { id: key, organizationId, leaseId, amount: centsToDecimal(amountCents), ...own },
      skipDuplicates: true,
    });
    if (count) {
      const says = line(formatMoney(amountCents), `Due ${formatDate(own.dueDate)}`);
      await note(tx, editor, charge, `${describeCharge(charge)} added: ${says}`);
      return;
    }
    const saved = await tx.charge.findFirst({ where: { id: key, organizationId, leaseId } });
    if (!saved || stampOf(toLedgerCharge(saved)) !== stampOf(charge))
      throw new ChargeChangeError('This charge is saved already. Close this to see it.');
  });
}

/** Down to nothing, it is waived: it stays on the ledger, so that it isn't charged again. */
export async function changeCharge(
  editor: Editor,
  id: string,
  { was, reason, amountCents, own, payBy }: Seen & ChargeInput,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  const leaseId = await client.$transaction(async (tx) => {
    const charge = await openCharge(tx, editor.organizationId, id, { was, reason }, now);
    const next: LedgerCharge = {
      ...charge,
      amountCents,
      ...(isByHand(charge) ? own : { payBy: moreTime(charge, payBy) }),
    };
    if (stampOf(next) === was) return null;
    await writeCharge(tx, charge, next);
    await note(tx, editor, charge, whatChanged(charge, next, reason));
    return charge.leaseId;
  });
  if (leaseId) await correctLateFees(editor.organizationId, leaseId, client);
}

/** Lets a charge go. One that a manager added comes off the ledger, and one of the lease is waived. */
export async function endCharge(
  editor: Editor,
  id: string,
  seen: Seen,
  { client = db, now = new Date() }: Options = {},
): Promise<void> {
  const leaseId = await client.$transaction(async (tx) => {
    const charge = await openCharge(tx, editor.organizationId, id, seen, now);
    if (isByHand(charge)) {
      await tx.charge.delete({ where: { id } });
      const due = `Due ${formatDate(charge.dueDate)}`;
      const says = line(formatMoney(charge.amountCents), due, seen.reason);
      await note(tx, editor, charge, `${describeCharge(charge)} removed: ${says}`);
    } else {
      const waived = { ...charge, amountCents: 0 };
      if (stampOf(waived) === seen.was) return null;
      await writeCharge(tx, charge, waived);
      await note(tx, editor, charge, whatChanged(charge, waived, seen.reason));
    }
    return charge.leaseId;
  });
  if (leaseId) await correctLateFees(editor.organizationId, leaseId, client);
}
