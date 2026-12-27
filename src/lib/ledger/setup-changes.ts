import type { Prisma } from '@prisma/client';
import { LeaseServiceError } from '@/lib/leases/error';
import {
  centsToDecimal,
  chargeData,
  computeBalance,
  onItsWay,
  startOfUtcDay,
  toCents,
  type Cents,
  type ChargeKindName,
} from './core';
import { setupKey, type SetupChargeKind } from './lease-setup';
import { toLedgerCharge, toLedgerPayment } from './store';

/**
 * The deposit and the fees of a running lease, once it says another amount. The charge follows while
 * nobody has paid it. One that is paid stays: what is asked for on top is a charge of its own, due
 * today, so that nobody is late with it since the day they moved in.
 */

export type SetupAmounts = Record<'deposit' | 'petDeposit' | 'moveInFee', Cents>;

const CHARGES: [keyof SetupAmounts, SetupChargeKind, ChargeKindName][] = [
  ['deposit', 'deposit', 'DEPOSIT'],
  ['petDeposit', 'pet-deposit', 'DEPOSIT'],
  ['moveInFee', 'move-in-fee', 'OTHER'],
];

export async function changeSetupCharges(
  tx: Prisma.TransactionClient,
  organizationId: string,
  { id: leaseId, startDate }: { id: string; startDate: Date },
  /** What this lease asks for itself, without what is held from the one before it. */
  { before, after, now }: { before: SetupAmounts; after: SetupAmounts; now: Date },
): Promise<void> {
  const other = CHARGES.filter(([name]) => before[name] !== after[name]);
  if (!other.length) return;
  const where = { organizationId, leaseId };
  const [charges, payments] = await Promise.all([
    tx.charge.findMany({ where }),
    tx.payment.findMany({ where }),
  ]);
  const { allocations } = computeBalance(
    charges.map(toLedgerCharge),
    onItsWay(payments.map(toLedgerPayment)),
  );
  const open = new Set(
    allocations.filter((one) => one.outstandingCents > 0).map(({ charge }) => charge.id),
  );
  const [today, day] = [now, startDate].map(startOfUtcDay);
  const due = day > today ? day : today;

  for (const [name, key, kind] of other) {
    const description = setupKey(key, leaseId);
    const rows = charges
      .filter(
        (row) => row.description === description || row.description?.startsWith(`${description}:`),
      )
      .sort((a, b) => b.dueDate.getTime() - a.dueDate.getTime() || (a.id < b.id ? 1 : -1));
    if (rows.some(({ depositReturnId }) => depositReturnId))
      throw new LeaseServiceError('This deposit is settled.', name);

    // What was asked for last comes off first.
    let less = before[name] - after[name];
    for (const row of less > 0 ? rows : []) {
      const asked = toCents(row.originalAmount ?? row.amount);
      const off = Math.min(less, asked);
      less -= off;
      const left = centsToDecimal(asked - off);
      const data = !row.originalAmount
        ? { amount: left }
        : { originalAmount: toCents(row.amount) === asked - off ? null : left };
      if (asked === off) await tx.charge.deleteMany({ where: { id: row.id, organizationId } });
      else if (off) await tx.charge.update({ where: { id: row.id }, data });
    }

    const more = after[name] - before[name];
    if (more <= 0) continue;
    const row = rows.find(
      ({ id, dueDate, originalAmount }) => !originalAmount && (open.has(id) || dueDate >= today),
    );
    if (row)
      await tx.charge.update({
        where: { id: row.id },
        data: { amount: centsToDecimal(toCents(row.amount) + more) },
      });
    else
      await tx.charge.create({
        data: {
          ...chargeData(organizationId, {
            ...{ leaseId, kind, amountCents: more, dueDate: due },
            description: rows.length
              ? `${description}:${due.toISOString().slice(0, 10)}`
              : description,
          }),
          createdAt: now,
        },
      });
  }
}
