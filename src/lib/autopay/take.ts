import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { centsToDecimal, chargeData, missingRent, monthKey, toCents } from '@/lib/ledger/core';
import { ensureRentCharges, lock, lockLedger } from '@/lib/ledger/store';
import { providerOf } from '@/lib/ledger/unanswered';
import type { PaymentsProvider } from '@/lib/providers/types';
import { cardFeeCents } from '@/lib/tenant-pay/core';
import { ONE_AT_A_TIME, passProcessingFees, POSTED_AS } from '@/lib/tenant-pay/service';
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
 * the provider is asked for the money: nobody can pay the same rent meanwhile, and nothing is lost if
 * the server stops in between. The next round asks again then, with the same key, and a provider takes
 * the money for that only once. What is declined isn't tried again, and the tenant hears of it.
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

/** Providers know a key for a day. After that, asking again could take the money twice. */
const ASK_AGAIN_MS = 23 * 3_600_000;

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

/** Puts a turn on the ledger as it stands now. The id of its run, where there is something to ask for. */
async function start(
  { organizationId, client, now, provider }: Job,
  { autopayId, leaseId, dueDate }: AutopayTurn,
): Promise<string | null> {
  const today = dayEverywhere(now);
  const passFees = await passProcessingFees(organizationId, client);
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
    const { agreedAt, paymentMethod: method } = await tx.autopay.findUniqueOrThrow({
      where: { id: autopayId },
      select: { agreedAt: true, paymentMethod: { select: { id: true, type: true } } },
    });
    const { cents } = turn;
    const tooLate = dueDate < daysAfter(today, -MAKE_UP_DAYS);
    const status = !cents ? 'NOTHING' : tooLate || !provider ? 'MISSED' : 'STARTED';
    const run = await tx.autopayRun.create({
      data: {
        organizationId,
        autopayId,
        leaseId,
        dueDate,
        paymentMethodId: method.id,
        amount: centsToDecimal(cents),
        cardFee: centsToDecimal(method.type === 'card' ? cardFeeCents(cents, passFees) : 0),
        status,
        createdAt: now,
      },
    });
    if (status !== 'STARTED') return null;
    // Ahead of its month, the ledger doesn't have this rent yet.
    const rent = missingRent(lease.terms, lease.charges, monthKey(today), monthKey(dueDate));
    await tx.charge.createMany({
      data: rent
        .filter((charge) => charge.dueDate <= dueDate)
        .map((charge) => ({ ...chargeData(organizationId, charge), createdAt: now })),
    });
    // A server that was off then is no reason for a late fee: it counts as sent on its day.
    const onTime = Math.max(beginsAt(turn.on).getTime(), agreedAt.getTime());
    await tx.payment.create({
      data: {
        organizationId,
        leaseId,
        amount: centsToDecimal(cents),
        status: 'PENDING',
        autopayRunId: run.id,
        createdAt: turn.on < today ? new Date(Math.min(onTime, now.getTime())) : now,
      },
    });
    return run.id;
  }, ONE_AT_A_TIME);
}

/** Asks the provider for the money of a run, and puts the answer on the ledger. */
async function ask(
  { organizationId, client, now, provider }: Job,
  runId: string,
): Promise<boolean> {
  const run = await client.autopayRun.findFirstOrThrow({
    where: { id: runId, organizationId },
    include: {
      payment: true,
      paymentMethod: true,
      autopay: { select: { tenant: { select: { id: true, name: true, email: true } } } },
    },
  });
  const { payment, paymentMethod: method } = run;
  const finish = () =>
    client.autopayRun.update({ where: { id: run.id }, data: { status: 'DONE' } });
  // Without an answer it stays on its way, until a manager says what became of it (`unanswered.ts`).
  const over = now.getTime() - run.createdAt.getTime() > ASK_AGAIN_MS;
  if (payment?.status !== 'PENDING' || payment.providerReference || over) {
    await finish();
    return false;
  }
  if (!provider) return false;
  const { tenant } = run.autopay;
  const type = method.type === 'card' ? 'card' : 'ach';
  const idempotencyKey = `autopay-${run.id}`;
  const customer = await provider.createCustomer({
    organizationId,
    email: tenant.email ?? `${tenant.id}@tenant.invalid`,
    name: tenant.name,
  });
  const { id, status } = await provider.charge({
    organizationId,
    customerId: customer.id,
    paymentMethodToken: method.providerToken,
    type,
    money: { amountCents: toCents(payment.amount) + toCents(run.cardFee), currency: 'usd' },
    idempotencyKey,
  });
  await client.$transaction([
    client.payment.updateMany({
      where: { id: payment.id, status: 'PENDING', providerReference: null },
      data: {
        status: POSTED_AS[status],
        providerReference: id || `declined:${idempotencyKey}`,
        paidAt: status === 'succeeded' ? now : null,
      },
    }),
    finish(),
  ]);
  return POSTED_AS[status] !== 'FAILED';
}

/** One lease's trouble is not another's. */
const attempt = (work: () => Promise<boolean>): Promise<boolean> =>
  work().catch((error) => {
    console.error('Autopay could not take a payment', error);
    return false;
  });

/** Takes what is due by now for one landlord, and says how many payments went out. */
export async function takeAutopay(
  organizationId: string,
  { client = db, now = new Date(), provider: given, leaseIds }: Options = {},
): Promise<number> {
  const [on, waiting] = await Promise.all([
    client.autopay.count({ where: { organizationId, stoppedAt: null } }),
    client.autopayRun.findMany({
      where: { organizationId, status: 'STARTED', ...(leaseIds && { leaseId: { in: leaseIds } }) },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  if (!on && !waiting.length) return 0;
  const job = { organizationId, client, now, provider: await providerOf(organizationId, given) };
  let taken = 0;
  for (const { id } of waiting) if (await attempt(() => ask(job, id))) taken++;
  if (!on) return taken;
  if (!leaseIds) await stopEnded(job);
  await ensureRentCharges(organizationId, now, client);
  const today = dayEverywhere(now);
  const until = daysAfter(today, Math.max(...DAYS_BEFORE));
  for (const { turns } of await leaseAutopays(client, organizationId, { now, until, leaseIds }))
    for (const turn of turns)
      if (
        turn.on <= today &&
        (await attempt(async () => {
          const run = await start(job, turn);
          return run ? ask(job, run) : false;
        }))
      )
        taken++;
  return taken;
}
