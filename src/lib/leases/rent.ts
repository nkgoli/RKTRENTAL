import type { Prisma } from '@prisma/client';
import { fitLateFees } from '@/lib/ledger/automatic-fees';
import {
  centsToDecimal,
  computeBalance,
  lateFeeKey,
  monthKey,
  onItsWay,
  rentKey,
  rentToChange,
  type LedgerCharge,
  type RentSchedule,
} from '@/lib/ledger/core';
import { lockLedger, toLedgerCharge, toLedgerPayment } from '@/lib/ledger/store';

/**
 * Brings rent that a lease has been charged already in line with how long it runs by now. Unpaid rent
 * for after its last day comes off, with the late fees for it, and its last month is cut to the days it
 * runs. Rent that is paid for later days stays, and comes back. With `from`, only rent for that day or
 * later is looked at.
 */
export async function fitRent(
  tx: Prisma.TransactionClient,
  organizationId: string,
  lease: RentSchedule,
  from?: Date,
): Promise<LedgerCharge[]> {
  await lockLedger(tx, organizationId, lease.id);
  const where = { organizationId, leaseId: lease.id };
  const [charges, payments] = await Promise.all([
    tx.charge.findMany({ where }),
    tx.payment.findMany({ where }),
  ]);
  const { gone, cut, paid } = rentToChange(
    lease,
    charges.map(toLedgerCharge),
    payments.map(toLedgerPayment),
    from,
  );
  if (gone.length) {
    const fees = gone.flatMap(({ description, dueDate }) => {
      const month = monthKey(dueDate);
      return description === rentKey(lease.id, month) ? [lateFeeKey(lease.id, month)] : [];
    });
    await tx.charge.deleteMany({
      where: { ...where, description: { in: [...gone.map((c) => c.description!), ...fees] } },
    });
  }
  for (const { charge, amountCents, coversThrough } of cut)
    await tx.charge.update({
      where: { id: charge.id },
      data: { amount: centsToDecimal(amountCents), coversThrough },
    });
  // What was paid in time can be all of it now.
  if (cut.length) await fitLateFees(tx, organizationId, lease.id);
  return paid;
}

/**
 * The deposit and the fees of a lease are due on its first day. If that is another one now, so are
 * they, except for what is paid.
 */
export async function moveSetupCharges(
  tx: Prisma.TransactionClient,
  organizationId: string,
  leaseId: string,
  startDate: Date,
): Promise<void> {
  const where = { organizationId, leaseId };
  const [charges, payments] = await Promise.all([
    tx.charge.findMany({ where }),
    tx.payment.findMany({ where }),
  ]);
  const { allocations } = computeBalance(
    charges.map(toLedgerCharge),
    onItsWay(payments.map(toLedgerPayment)),
  );
  const open = allocations.flatMap(({ charge: { id, description, amountCents }, paidCents }) =>
    description?.startsWith('setup:') && (paidCents < amountCents || !amountCents) ? [id!] : [],
  );
  if (open.length)
    await tx.charge.updateMany({
      where: { ...where, id: { in: open } },
      data: { dueDate: startDate },
    });
}
