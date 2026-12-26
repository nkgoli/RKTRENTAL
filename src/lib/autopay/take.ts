import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { centsToDecimal, chargeData, missingRent, monthKey } from '@/lib/ledger/core';
import { ensureRentCharges, homeState, lock, lockLedger, ONE_AT_A_TIME } from '@/lib/ledger/store';
import { cardFeeCents } from '@/lib/payments/card-fee';
import { askFor, toAskFor } from '@/lib/payments/online';
import { providerOf, works } from '@/lib/payments/provider';
import { cardFees } from '@/lib/payments/settings';
import type { PaymentsProvider } from '@/lib/providers/types';
import {
  beginsAt,
  DAYS_BEFORE,
  dayEverywhere,
  daysAfter,
  MAKE_UP_DAYS,
  type AutopayTurn,
} from './plan';
import { leaseAutopays } from './store';

/**
 * Takes the rent that is autopay's to pay by now. The payment is on the ledger, as on its way, before
 * the provider is asked for the money (`payments/online.ts`): nobody can pay the same rent meanwhile, and
 * nothing is lost if the server stops in between. What is declined isn't tried again, and the tenant
 * hears of it.
 */

type Options = {
  client?: PrismaClient;
  now?: Date;
  provider?: PaymentsProvider;
  /** Only for these. */
  leaseIds?: string[];
};
type Job = {
  organizationId: string;
  client: PrismaClient;
  now: Date;
  /** Null while payments are not connected. */
  provider: PaymentsProvider | null;
};

/** Whoever has left doesn't pay any more. */
async function stopEnded({ organizationId, client, now }: Job): Promise<void> {
  const on = await client.autopay.findMany({
    where: { organizationId, stoppedAt: null },
    select: {
      id: true,
      unitId: true,
      tenant: {
        select: {
          leases: {
            where: { lease: { status: 'ACTIVE' } },
            select: { lease: { select: { unitId: true } } },
          },
        },
      },
    },
  });
  const ended = on.filter(
    ({ unitId, tenant }) => !tenant.leases.some(({ lease }) => lease.unitId === unitId),
  );
  if (ended.length)
    await client.autopay.updateMany({
      where: { id: { in: ended.map(({ id }) => id) }, stoppedAt: null },
      data: { stoppedAt: now },
    });
}

/** Puts a turn on the ledger as it stands now. The id of its payment, where there is one to ask for. */
async function start(
  { organizationId, client, now, provider }: Job,
  { autopayId, leaseId, dueDate }: AutopayTurn,
): Promise<string | null> {
  const today = dayEverywhere(now);
  const rateIn = await cardFees(organizationId, client);
  return client.$transaction(async (tx) => {
    // The same lock as for a payment that somebody makes by hand.
    await lock(tx, `pay:${leaseId}`);
    await lockLedger(tx, organizationId, leaseId);
    const [lease] = await leaseAutopays(tx, organizationId, {
      now,
      until: dueDate,
      leaseIds: [leaseId],
    });
    // It may be paid by now, or turned off, or another round was faster.
    const turn = lease?.turns.find(
      (one) => one.autopayId === autopayId && one.dueDate.getTime() === dueDate.getTime(),
    );
    if (!turn || turn.on > today) return null;
    const {
      agreedAt,
      paymentMethod: method,
      unit: { property },
    } = await tx.autopay.findUniqueOrThrow({
      where: { id: autopayId },
      select: { agreedAt: true, paymentMethod: true, ...homeState },
    });
    const { cents } = turn;
    const tooLate = dueDate < daysAfter(today, -MAKE_UP_DAYS);
    const status = !cents ? 'NOTHING' : tooLate || !works(method, provider) ? 'MISSED' : 'DONE';
    const run = await tx.autopayRun.create({
      data: {
        organizationId,
        autopayId,
        leaseId,
        dueDate,
        paymentMethodId: method.id,
        amount: centsToDecimal(cents),
        status,
        createdAt: now,
      },
    });
    if (status !== 'DONE') return null;
    // Ahead of its month, the ledger doesn't have this rent yet.
    const rent = missingRent(lease.terms, lease.charges, monthKey(today), monthKey(dueDate));
    await tx.charge.createMany({
      data: rent
        .filter((charge) => charge.dueDate <= dueDate)
        .map((charge) => ({ ...chargeData(organizationId, charge), createdAt: now })),
    });
    // A server that was off then is no reason for a late fee: it counts as sent on its day.
    const onTime = Math.max(beginsAt(turn.on).getTime(), agreedAt.getTime());
    const { id } = await tx.payment.create({
      data: toAskFor({
        organizationId,
        leaseId,
        paymentMethodId: method.id,
        autopayRunId: run.id,
        amountCents: cents,
        feeCents: cardFeeCents(method, cents, rateIn(property.state)),
        key: `autopay-${run.id}`,
        now,
        sentAt: turn.on < today ? new Date(Math.min(onTime, now.getTime())) : now,
      }),
    });
    return id;
  }, ONE_AT_A_TIME);
}

/** Takes what is due by now for one landlord, and says how many payments went out. */
export async function takeAutopay(
  organizationId: string,
  { client = db, now = new Date(), provider: given, leaseIds }: Options = {},
): Promise<number> {
  if (!(await client.autopay.count({ where: { organizationId, stoppedAt: null } }))) return 0;
  const provider = await providerOf(organizationId, { client, provider: given });
  const job = { organizationId, client, now, provider };
  if (!leaseIds) await stopEnded(job);
  await ensureRentCharges(organizationId, now, client);
  const today = dayEverywhere(now);
  const until = daysAfter(today, Math.max(...DAYS_BEFORE));
  const leases = await leaseAutopays(client, organizationId, { now, until, leaseIds });
  let taken = 0;
  for (const turn of leases.flatMap(({ turns }) => turns).filter(({ on }) => on <= today))
    try {
      const paymentId = await start(job, turn);
      if (!paymentId) continue;
      const { status } = await askFor(client, paymentId, { provider: given, now });
      if (status !== 'FAILED') taken++;
    } catch (error) {
      // One lease's trouble is not another's. What got no answer is asked about again (`unanswered.ts`).
      console.error('Autopay could not take a payment', error);
    }
  return taken;
}
