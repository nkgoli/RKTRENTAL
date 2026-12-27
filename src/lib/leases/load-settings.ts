import type { PrismaClient } from '@prisma/client';
import { inShort, tenantAutopays } from '@/lib/autopay/office';
import { db } from '@/lib/db/client';
import type { Autopay } from '@/lib/homes/types';
import { feeByLaw, lateFeesFrom } from '@/lib/ledger/automatic-fees';
import type { Cents } from '@/lib/ledger/core';
import { offerOf, type MethodOffer } from '@/lib/payments/methods';
import { providerOf } from '@/lib/payments/provider';
import type { PaymentsProvider } from '@/lib/providers/types';

/** What can be otherwise for one lease than for all the others (`settings.ts`), and how it is now. */
export type LeaseSettings = {
  leaseId: string;
  unitId: string;
  tenants: { id: string; name: string }[];
  /** Null where the app adds none on any lease, or this one has no fee. */
  lateFees: { on: boolean; graceDays: number; cents: Cents } | null;
  /** Null while nobody takes payments for the landlord. */
  online: { on: boolean; takes: MethodOffer['takes'] } | null;
  /** Of the tenants who have it on. */
  autopays: Autopay[];
  /** Money is on its way, and nothing here stops that. */
  onItsWay: boolean;
};

/** A tenant paid in the app, or autopay did, and the bank hasn't said yet how it ended. */
export const isOnItsWay = (
  payments: readonly { status: string; paymentMethodId: string | null }[],
) =>
  payments.some(({ status, paymentMethodId }) => status === 'PENDING' && paymentMethodId !== null);

type Lease = Parameters<typeof feeByLaw>[0] & {
  id: string;
  organizationId: string;
  unitId: string;
  status: string;
  lateFeesOff: boolean;
  onlineOff: boolean;
  tenants: { tenant: { id: string; name: string } }[];
  payments: Parameters<typeof isOnItsWay>[0];
};

/** Null for a lease that doesn't run, and where nothing can be set. */
export async function loadLeaseSettings(
  lease: Lease,
  now: Date,
  { client = db, provider: given }: { client?: PrismaClient; provider?: PaymentsProvider } = {},
): Promise<LeaseSettings | null> {
  if (lease.status !== 'ACTIVE') return null;
  const { id: leaseId, organizationId, unitId } = lease;
  const [since, provider, autopays] = await Promise.all([
    lateFeesFrom(organizationId, client),
    providerOf(organizationId, { client, provider: given }),
    tenantAutopays(organizationId, now, { client, provider: given, leaseIds: [leaseId] }),
  ]);
  const { graceDays, cents, leaseCents } = feeByLaw(lease);
  const lateFees = since && leaseCents > 0 ? { on: !lease.lateFeesOff, graceDays, cents } : null;
  const online = provider && { on: !lease.onlineOff, takes: offerOf(provider).takes };
  if (!lateFees && !online && !autopays.length) return null;
  return {
    leaseId,
    unitId,
    tenants: lease.tenants.map(({ tenant: { id, name } }) => ({ id, name })),
    lateFees,
    online,
    autopays: autopays.map(inShort),
    onItsWay: isOnItsWay(lease.payments),
  };
}
