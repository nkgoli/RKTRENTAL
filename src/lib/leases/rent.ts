import { Prisma } from '@prisma/client';
import { fitLateFees } from '@/lib/ledger/automatic-fees';
import {
  centsToDecimal,
  computeBalance,
  onItsWay,
  rentToChange,
  type LedgerCharge,
  type RentSchedule,
} from '@/lib/ledger/core';
import { homeState, lockLedger, toLedgerCharge, toLedgerPayment } from '@/lib/ledger/store';
import {
  chargeOf,
  feeKeyOf,
  rentRow,
  takenOff,
  withTaken,
  type RentRow,
  type TakenRent,
} from '@/lib/ledger/taken';

/**
 * Brings rent that a lease has been charged already in line with how long it runs by now. Unpaid rent
 * for after its last day comes off, with the late fees for it, and its last month is cut to the days it
 * runs. Rent that is paid for later days stays, and is what this returns. The lease keeps what came off:
 * each time all of that is put back first, so another last day counts as if it had been the only one.
 * With `from`, only rent for that day or later is looked at, and nothing is put back.
 */
export async function fitRent(
  tx: Prisma.TransactionClient,
  organizationId: string,
  lease: RentSchedule,
  { from, now = new Date() }: { from?: Date; now?: Date } = {},
): Promise<LedgerCharge[]> {
  await lockLedger(tx, organizationId, lease.id);
  const where = { organizationId, leaseId: lease.id };
  const [charges, payments, kept] = await Promise.all([
    tx.charge.findMany({ where }),
    tx.payment.findMany({ where }),
    tx.lease.findFirst({
      where: { id: lease.id, organizationId },
      select: { takenRent: true, ...homeState },
    }),
  ]);
  const earlier = (kept?.takenRent ?? []) as TakenRent[];
  const state = kept?.unit.property.state ?? null;
  const rows = charges.flatMap((charge) => rentRow(charge) ?? []);
  const full = from ? rows : withTaken({ ...lease, state }, earlier, rows, now);
  const known = new Map(rows.map((row) => [row.id, row]));
  const { gone, cut, paid } = rentToChange(
    lease,
    [
      ...full.map((row) => chargeOf(lease.id, row)),
      ...charges.filter(({ id }) => !known.has(id)).map(toLedgerCharge),
    ],
    payments.map(toLedgerPayment),
    from,
  );
  const off = new Set(gone.map(({ id }) => id));
  const fees = new Set(gone.map((charge) => feeKeyOf(lease.id, charge)));
  const parts = new Map(cut.map(({ charge, ...part }) => [charge.id, part]));
  const fitted = full.flatMap((row): RentRow[] => {
    if (off.has(row.id) || fees.has(row.description)) return [];
    const part = parts.get(row.id);
    if (!part) return [row];
    const { amountCents, coversThrough } = part;
    const day = coversThrough.toISOString().slice(0, 10);
    return [{ ...row, amount: centsToDecimal(amountCents), coversThrough: day }];
  });
  const changed = await writeRows(tx, where, known, fitted);
  // What was paid in time can be all of it now.
  if (changed) await fitLateFees(tx, organizationId, lease.id);
  const left = changed ? await tx.charge.findMany({ where }) : charges;
  const taken = takenOff(
    full,
    left.flatMap((charge) => rentRow(charge) ?? []),
    now,
    from && earlier,
  );
  if (taken.length || earlier.length)
    await tx.lease.updateMany({
      where: { id: lease.id, organizationId },
      data: { takenRent: taken.length ? taken : Prisma.DbNull },
    });
  return paid;
}

/** Stores the rent of a lease the way it is by now, and says whether that changed anything. */
async function writeRows(
  tx: Prisma.TransactionClient,
  where: { organizationId: string; leaseId: string },
  stored: ReadonlyMap<string, RentRow>,
  rows: readonly RentRow[],
): Promise<boolean> {
  const ids = new Set(rows.map(({ id }) => id));
  const gone = [...stored.keys()].filter((id) => !ids.has(id));
  const back = rows.filter(({ id }) => !stored.has(id));
  const other = rows.filter((row) => {
    const was = stored.get(row.id);
    return was && (was.amount !== row.amount || was.coversThrough !== row.coversThrough);
  });
  if (gone.length) await tx.charge.deleteMany({ where: { ...where, id: { in: gone } } });
  for (const { id, amount, originalAmount, coversThrough } of other)
    await tx.charge.update({
      where: { id },
      data: {
        amount,
        originalAmount,
        coversThrough: coversThrough && new Date(coversThrough),
      },
    });
  if (back.length)
    await tx.charge.createMany({
      data: back.map(({ createdAt, dueDate, coversThrough, ...row }) => ({
        ...{ ...where, ...row },
        dueDate: new Date(dueDate),
        coversThrough: coversThrough && new Date(coversThrough),
        createdAt: new Date(createdAt),
      })),
    });
  return gone.length + other.length + back.length > 0;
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
