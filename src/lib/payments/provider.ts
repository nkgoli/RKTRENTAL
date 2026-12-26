import { MockPaymentsProvider } from '@/lib/providers/mock';
import { isSandboxEnabled } from '@/lib/providers/sandbox';
import type { PaymentsProvider } from '@/lib/providers/types';

/** Where something was saved: the provider, and the landlord's account there. */
export type Place = { provider: string; accountId: string | null };

const isFrom = (provider: PaymentsProvider, { provider: name, accountId }: Place) =>
  provider.name === name && provider.accountId === accountId;

/** Who takes the payments of a landlord's tenants. Null while nobody does. */
export async function providerOf(
  organizationId: string,
  given?: PaymentsProvider,
): Promise<PaymentsProvider | null> {
  return given ?? (isSandboxEnabled() ? new MockPaymentsProvider() : null);
}

/** Who has the money of a payment, going by what it was paid with. By now, others may take new ones. */
export async function providerBehind(
  organizationId: string,
  method: Place | null,
  given?: PaymentsProvider,
): Promise<PaymentsProvider | null> {
  const provider = await providerOf(organizationId, given);
  return provider && (!method || isFrom(provider, method)) ? provider : null;
}

/** Whether rent can be paid with it now. */
export const works = (
  method: Place & { problem: string | null; removedAt: Date | null },
  provider: PaymentsProvider | null,
): boolean => Boolean(provider && isFrom(provider, method) && !method.problem && !method.removedAt);
