import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { saveGroupSettings } from '@/lib/integrations/service';
import {
  GROUP_KIND,
  readSettings,
  SETTINGS_PROVIDER,
  type PaymentSettings,
} from '@/lib/integrations/settings';
import { cardFeeRate } from './card-fee';

type Client = PrismaClient | Prisma.TransactionClient;

/** What a landlord has said about cards. */
export async function paymentSettings(
  organizationId: string,
  client: Client = db,
): Promise<PaymentSettings> {
  const row = await client.providerConnection.findUnique({
    where: {
      organizationId_kind_provider: {
        organizationId,
        kind: GROUP_KIND.payments,
        provider: SETTINGS_PROVIDER,
      },
    },
    select: { settings: true },
  });
  return readSettings('payments', row?.settings);
}

/** Changes some of it. */
export async function changePaymentSettings(
  organizationId: string,
  change: Partial<PaymentSettings>,
  client: Client = db,
): Promise<void> {
  const settings = { ...(await paymentSettings(organizationId, client)), ...change };
  await saveGroupSettings(organizationId, 'payments', settings, client.providerConnection);
}

/** What a landlord's tenants pay on top with a credit card, by the state that the home is in. */
export async function cardFees(
  organizationId: string,
  client: Client = db,
): Promise<(state: string) => number> {
  const { passProcessingFees } = await paymentSettings(organizationId, client);
  return (state) => (passProcessingFees ? cardFeeRate(state) : 0);
}

/** The most that it can be for one tenant: they can have homes in two states. */
export async function tenantCardFee(
  { organizationId, tenantId }: { organizationId: string; tenantId: string },
  client: Client = db,
): Promise<number> {
  const [rateIn, properties] = await Promise.all([
    cardFees(organizationId, client),
    client.property.findMany({
      where: {
        organizationId,
        units: {
          some: { leases: { some: { status: { not: 'DRAFT' }, tenants: { some: { tenantId } } } } },
        },
      },
      distinct: ['state'],
      select: { state: true },
    }),
  ]);
  return Math.max(0, ...properties.map(({ state }) => rateIn(state)));
}
