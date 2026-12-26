import type { Charge, Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { isOnStatement, ON_STATEMENT } from '@/lib/deposits/store';
import { recordLeaseEvents } from '@/lib/leases/events';
import { formatDate } from '@/lib/properties/format';
import { correctLateFees } from './automatic-fees';
import { centsToDecimal, toCents, type Cents } from './core';
import { describeCharge, formatMoney, isReservedDescription } from './statement';
import { lockLedger } from './store';

/** Charges a manager puts right, lowers or lets go. The lease's activity keeps what they said. */

export class ChargeChangeError extends Error {}

type Editor = { organizationId: string; name: string };
type Change = {
  /** What the manager saw when they changed it. */
  was: Cents;
  reason: string | null;
};
type Options = { client?: PrismaClient };

/** The charge as it still is, with its ledger held back until the change is saved. */
async function openCharge(
  tx: Prisma.TransactionClient,
  organizationId: string,
  id: string,
  was: Cents,
): Promise<Charge> {
  const where = { id, organizationId };
  const found = await tx.charge.findFirst({ where, select: { leaseId: true } });
  if (found) await lockLedger(tx, organizationId, found.leaseId);
  const charge = found && (await tx.charge.findFirst({ where }));
  if (!charge || toCents(charge.amount) !== was)
    throw new ChargeChangeError('This charge has changed. Reload the page.');
  const { leaseId, createdAt, depositReturnId } = charge;
  if (depositReturnId || (await isOnStatement(tx, organizationId, leaseId, createdAt)))
    throw new ChargeChangeError(ON_STATEMENT);
  return charge;
}

const note = (
  tx: Prisma.TransactionClient,
  { organizationId, name }: Editor,
  charge: Charge,
  said: string,
  reason: string | null,
) =>
  recordLeaseEvents(tx, organizationId, charge.leaseId, [
    {
      kind: 'NOTE',
      area: 'MONEY',
      actorName: name,
      message: [
        `${describeCharge(charge)} ${said}`,
        `Due ${formatDate(charge.dueDate)}`,
        ...(reason ? [reason] : []),
      ].join(' · '),
    },
  ]);

/** Down to nothing, it is waived: it stays on the ledger, so that it isn't charged again. */
export async function changeCharge(
  editor: Editor,
  id: string,
  { amountCents, was, reason }: Change & { amountCents: Cents },
  { client = db }: Options = {},
): Promise<void> {
  const leaseId = await client.$transaction(async (tx) => {
    const charge = await openCharge(tx, editor.organizationId, id, was);
    if (amountCents === was) return null;
    const original = charge.originalAmount ? toCents(charge.originalAmount) : was;
    await tx.charge.update({
      where: { id },
      data: {
        amount: centsToDecimal(amountCents),
        originalAmount: original === amountCents ? null : centsToDecimal(original),
      },
    });
    const said = amountCents
      ? `changed: ${formatMoney(was)} → ${formatMoney(amountCents)}`
      : `waived: ${formatMoney(was)}`;
    await note(tx, editor, charge, said, reason);
    return charge.leaseId;
  });
  if (leaseId) await correctLateFees(editor.organizationId, leaseId, client);
}

/** Takes a charge off that a manager had added by hand. */
export async function removeCharge(
  editor: Editor,
  id: string,
  { was, reason }: Change,
  { client = db }: Options = {},
): Promise<void> {
  const leaseId = await client.$transaction(async (tx) => {
    const charge = await openCharge(tx, editor.organizationId, id, was);
    if (isReservedDescription(charge.description ?? ''))
      throw new ChargeChangeError('The lease charges this. Waive it instead.');
    await tx.charge.delete({ where: { id } });
    await note(tx, editor, charge, `removed: ${formatMoney(was)}`, reason);
    return charge.leaseId;
  });
  await correctLateFees(editor.organizationId, leaseId, client);
}
