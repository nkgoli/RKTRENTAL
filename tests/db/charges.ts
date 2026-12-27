import type { PrismaClient } from '@prisma/client';
import { changeCharge } from '@/lib/ledger/charges';
import { stampOf } from '@/lib/ledger/core';
import type { ChargeInput } from '@/lib/ledger/payment-input';
import { toLedgerCharge } from '@/lib/ledger/store';

/** Everything that a manager sees of a charge by now. */
export const seen = async (client: PrismaClient, id: string) =>
  stampOf(toLedgerCharge(await client.charge.findUniqueOrThrow({ where: { id } })));

/** Saves another amount for a charge as it is by now, and whatever else is given. */
export const changeTo = async (
  client: PrismaClient,
  editor: Parameters<typeof changeCharge>[0],
  id: string,
  amountCents: number,
  change: Partial<ChargeInput & { was: string }> = {},
) => {
  const was = change.was ?? (await seen(client, id));
  const rest = { reason: null, own: null, payBy: null, ...change };
  return changeCharge(editor, id, { amountCents, ...rest, was }, { client });
};
