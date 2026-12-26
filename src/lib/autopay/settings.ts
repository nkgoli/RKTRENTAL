import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { recordLeaseEvents } from '@/lib/leases/events';
import { centsToDecimal, toCents, type Cents } from '@/lib/ledger/core';
import { formatMoney } from '@/lib/ledger/statement';
import { lock } from '@/lib/ledger/store';
import { providerOf } from '@/lib/ledger/unanswered';
import type { PaymentsProvider } from '@/lib/providers/types';
import type { PayMethodType } from '@/lib/tenant-pay/core';
import { addPaymentMethod, TenantPayError } from '@/lib/tenant-pay/service';
import { DAYS_BEFORE } from './plan';
import { rentedHomes } from './store';

/** Who has autopay, and for how much: tenants turn it on for their own home, change it and turn it off. */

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
  payWith: { methodId: string } | { type: PayMethodType; token: string };
};
type Tenant = { organizationId: string; tenantId: string; name: string };
type Options = { client?: PrismaClient; now?: Date; provider?: PaymentsProvider };

async function methodFor(
  { organizationId, tenantId }: Tenant,
  payWith: AutopayChoice['payWith'],
  client: PrismaClient,
  provider: PaymentsProvider,
): Promise<string> {
  if ('methodId' in payWith) {
    const own = { id: payWith.methodId, organizationId, tenantId };
    if (!(await client.paymentMethod.count({ where: own }))) throw new AutopayError('method');
    return payWith.methodId;
  }
  try {
    const { methodId } = await addPaymentMethod(
      { organizationId, tenantId, method: payWith.type, providerToken: payWith.token },
      { client, provider },
    );
    return methodId;
  } catch (error) {
    if (error instanceof TenantPayError) throw new AutopayError('method');
    throw error;
  }
}

const whenText = (daysBefore: number) =>
  daysBefore
    ? `${daysBefore} ${daysBefore === 1 ? 'day' : 'days'} before rent is due`
    : 'on the day rent is due';

/** Turns autopay on for a home, or changes it. Says what that made of it. */
export async function setAutopay(
  tenant: Tenant,
  { unitId, daysBefore, shareCents, rentCents, payWith }: AutopayChoice,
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
  const provider = await providerOf(organizationId, given);
  if (!provider) throw new AutopayError('unavailable');
  const paymentMethodId = await methodFor(tenant, payWith, client, provider);
  const upToCents = shareCents ?? rentCents;
  const data = {
    paymentMethodId,
    daysBefore,
    share: shareCents === null ? null : centsToDecimal(shareCents),
    upTo: centsToDecimal(upToCents),
  };
  return client.$transaction(async (tx) => {
    await lock(tx, `autopay:${tenantId}:${unitId}`);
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
      update: { ...data, agreedAt: now, ...(on ? {} : { since: now, stoppedAt: null }) },
    });
    const amount = `${formatMoney(upToCents)}${shareCents === null ? '' : ` of ${formatMoney(rentCents)}`}`;
    await recordLeaseEvents(tx, organizationId, home.leaseId, [
      {
        kind: 'NOTE',
        tenantId,
        actorName: name,
        message: `Autopay ${on ? 'changed' : 'turned on'} by ${name}: ${amount} a month, ${whenText(daysBefore)}`,
      },
    ]);
    return { autopayId: id, leaseIds: home.leaseIds, change: on ? 'changed' : 'on' };
  });
}

/** Turns it off. What has been sent by then still arrives. Null where it wasn't on. */
export async function stopAutopay(
  { organizationId, tenantId, name }: Tenant,
  unitId: string,
  { client = db, now = new Date() }: Omit<Options, 'provider'> = {},
): Promise<{ autopayId: string } | null> {
  return client.$transaction(async (tx) => {
    await lock(tx, `autopay:${tenantId}:${unitId}`);
    const own = { organizationId, tenantId, unitId, stoppedAt: null };
    const autopay = await tx.autopay.findFirst({ where: own, select: { id: true } });
    if (!autopay) return null;
    await tx.autopay.update({ where: { id: autopay.id }, data: { stoppedAt: now } });
    const homes = await rentedHomes(tx, organizationId, tenantId, now);
    const home = homes.find((one) => one.unitId === unitId);
    if (home)
      await recordLeaseEvents(tx, organizationId, home.leaseId, [
        {
          kind: 'NOTE',
          tenantId,
          actorName: name,
          message: `Autopay turned off by ${name}`,
        },
      ]);
    return { autopayId: autopay.id };
  });
}
