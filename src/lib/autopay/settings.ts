import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { recordLeaseEvents } from '@/lib/leases/events';
import { centsToDecimal, toCents, type Cents } from '@/lib/ledger/core';
import { formatMoney } from '@/lib/ledger/statement';
import { lock } from '@/lib/ledger/store';
import { providerOf, works } from '@/lib/payments/provider';
import type { PaymentsProvider } from '@/lib/providers/types';
import { DAYS_BEFORE } from './plan';
import { rentedHomes } from './store';

/**
 * Who has autopay, and for how much: tenants turn it on for their own home, change it and turn it off.
 * Their landlord can only turn it off.
 */

export type AutopayProblem =
  | 'no-lease'
  | 'rent-changed'
  | 'amount'
  /** Somebody else on the lease pays all of it by autopay. */
  | 'roommate'
  | 'method'
  | 'unavailable';
export class AutopayError extends Error {
  constructor(readonly problem: AutopayProblem) {
    super(problem);
  }
}

/** What a tenant agrees to on the page. */
export type AutopayChoice = {
  unitId: string;
  daysBefore: number;
  /** Their part of a month's rent; null for all of it. */
  shareCents: Cents | null;
  /** The rent that the page named. */
  rentCents: Cents;
  /** One that they have saved. */
  paymentMethodId: string;
};
type Tenant = { organizationId: string; tenantId: string; name: string };
type Options = { client?: PrismaClient; now?: Date; provider?: PaymentsProvider };

const whenText = (daysBefore: number) =>
  daysBefore
    ? `${daysBefore} ${daysBefore === 1 ? 'day' : 'days'} before rent is due`
    : 'on the day rent is due';

/** Turns autopay on for a home, or changes it. Says what that made of it. */
export async function setAutopay(
  tenant: Tenant,
  { unitId, daysBefore, shareCents, rentCents, paymentMethodId }: AutopayChoice,
  { client = db, now = new Date(), provider: given }: Options = {},
): Promise<{ autopayId: string; leaseIds: string[]; change: 'on' | 'changed' | null }> {
  const { organizationId, tenantId, name } = tenant;
  const homes = await rentedHomes(client, organizationId, tenantId, now);
  const home = homes.find((one) => one.unitId === unitId);
  if (!home) throw new AutopayError('no-lease');
  // Nobody agrees to a rent they haven't seen.
  if (rentCents !== home.rentCents) throw new AutopayError('rent-changed');
  const early = DAYS_BEFORE.some((days) => days === daysBefore);
  const part = shareCents === null || (home.people > 1 && Number.isSafeInteger(shareCents));
  if (!early || !part || (shareCents !== null && (shareCents <= 0 || shareCents > rentCents)))
    throw new AutopayError('amount');
  const all = { organizationId, unitId, tenantId: { not: tenantId }, share: null, stoppedAt: null };
  if (shareCents === null && (await client.autopay.count({ where: all })))
    throw new AutopayError('roommate');
  const provider = await providerOf(organizationId, { client, provider: given });
  if (!provider || home.onlineOff) throw new AutopayError('unavailable');
  const upToCents = shareCents ?? rentCents;
  const data = {
    paymentMethodId,
    daysBefore,
    share: shareCents === null ? null : centsToDecimal(shareCents),
    upTo: centsToDecimal(upToCents),
  };
  return client.$transaction(async (tx) => {
    await lock(tx, `autopay:${tenantId}:${unitId}`);
    // Nobody removes it at the same moment: that takes the same row.
    await tx.$queryRaw`SELECT 1 FROM "PaymentMethod" WHERE "id" = ${paymentMethodId} FOR UPDATE`;
    const own = { id: paymentMethodId, organizationId, tenantId };
    const method = await tx.paymentMethod.findFirst({ where: own });
    if (!method || !works(method, provider)) throw new AutopayError('method');
    const where = { tenantId_unitId: { tenantId, unitId } };
    const before = await tx.autopay.findUnique({ where });
    const on = before && !before.stoppedAt;
    if (
      on &&
      before.paymentMethodId === paymentMethodId &&
      before.daysBefore === daysBefore &&
      (before.share && toCents(before.share)) === shareCents &&
      toCents(before.upTo) === upToCents
    )
      return { autopayId: before.id, leaseIds: home.leaseIds, change: null };
    const { id } = await tx.autopay.upsert({
      where,
      create: { organizationId, tenantId, unitId, ...data, since: now, agreedAt: now },
      update: {
        ...data,
        agreedAt: now,
        ...(on ? {} : { since: now, stoppedAt: null, stoppedByOffice: false }),
      },
    });
    const amount = `${formatMoney(upToCents)}${shareCents === null ? '' : ` of ${formatMoney(rentCents)}`}`;
    await recordLeaseEvents(tx, organizationId, home.leaseId, [
      {
        kind: 'NOTE',
        area: 'MONEY',
        tenantId,
        actorName: name,
        message: `Autopay ${on ? 'changed' : 'turned on'} by ${name}: ${amount} a month, ${whenText(daysBefore)}`,
      },
    ]);
    return { autopayId: id, leaseIds: home.leaseIds, change: on ? 'changed' : 'on' };
  });
}

type Whose = { tenantId: string; unitId: string };
type Editor = { organizationId: string; name: string };
type Stopped = { autopayId: string } | null;

/** What has been sent by then still arrives. Null where it wasn't on. */
async function stop(
  tx: Prisma.TransactionClient,
  { name: actorName, organizationId }: Editor,
  { tenantId, unitId }: Whose,
  now: Date,
  /** Their landlord does it, and not the tenant. */
  byOffice: boolean,
): Promise<Stopped> {
  await lock(tx, `autopay:${tenantId}:${unitId}`);
  const autopay = await tx.autopay.findFirst({
    where: { organizationId, tenantId, unitId, stoppedAt: null },
    select: { id: true, tenant: { select: { name: true } } },
  });
  if (!autopay) return null;
  await tx.autopay.update({
    where: { id: autopay.id },
    data: { stoppedAt: now, stoppedByOffice: byOffice },
  });
  const homes = await rentedHomes(tx, organizationId, tenantId, now);
  const home = homes.find((one) => one.unitId === unitId);
  if (home)
    await recordLeaseEvents(tx, organizationId, home.leaseId, [
      {
        kind: 'NOTE',
        area: 'MONEY',
        tenantId,
        actorName,
        message: byOffice
          ? `Autopay of ${autopay.tenant.name} turned off`
          : `Autopay turned off by ${actorName}`,
      },
    ]);
  return { autopayId: autopay.id };
}

/** Turns off a tenant's own. */
export const stopAutopay = (
  { tenantId, ...tenant }: Tenant,
  unitId: string,
  { client = db, now = new Date() }: Omit<Options, 'provider'> = {},
): Promise<Stopped> =>
  client.$transaction((tx) => stop(tx, tenant, { tenantId, unitId }, now, false));

/** Turns off that of a tenant, for their landlord. Only they can turn it on again. */
export const stopAutopayOf = (
  editor: Editor,
  whose: Whose,
  { client = db, now = new Date() }: Omit<Options, 'provider'> = {},
): Promise<Stopped> => client.$transaction((tx) => stop(tx, editor, whose, now, true));

/** The same for every home they have it on for, as part of something else. */
export async function stopEveryAutopayOf(
  tx: Prisma.TransactionClient,
  editor: Editor,
  tenantId: string,
  now: Date,
): Promise<string[]> {
  const on = await tx.autopay.findMany({
    where: { organizationId: editor.organizationId, tenantId, stoppedAt: null },
    orderBy: { unitId: 'asc' },
    select: { unitId: true },
  });
  const stopped: string[] = [];
  for (const { unitId } of on) {
    const one = await stop(tx, editor, { tenantId, unitId }, now, true);
    if (one) stopped.push(one.autopayId);
  }
  return stopped;
}
