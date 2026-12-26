import { activeIntegration } from '@/lib/integrations/active';
import {
  MockCompsProvider,
  MockRentometerProvider,
  MockScreeningProvider,
} from './mock';
import { isSandboxEnabled } from './sandbox';
import type { CompsProvider, ScreeningProvider } from './types';

export async function screeningProvider(organizationId: string): Promise<ScreeningProvider> {
  const { connection, settings } = await activeIntegration(organizationId, 'screening', [
    'transunion',
    'checkr',
    'mock',
  ]);
  if (
    isSandboxEnabled() &&
    (!connection ||
      connection.provider === 'mock' ||
      connection.provider === 'transunion' ||
      connection.provider === 'checkr')
  )
    return new MockScreeningProvider(settings.defaultPackage);
  throw new Error('Screening provider unavailable');
}

export async function compsProvider(organizationId: string): Promise<CompsProvider> {
  const { connection, settings } = await activeIntegration(organizationId, 'comps', [
    'rentometer',
    'rentrange',
    'mock',
  ]);
  if (!isSandboxEnabled()) throw new Error('Mock comps provider requires ROCKETRENTAL_SANDBOX=true');
  // No live rent comps adapter is wired in yet; mock market data is sandbox-only.
  if (connection?.provider === 'rentometer')
    return new MockRentometerProvider(settings.radiusMiles);
  return new MockCompsProvider(settings.radiusMiles);
}

export type {
  PaymentsProvider,
  ScreeningProvider,
  CompsProvider,
  Comparable,
  CompsSearch,
  CompStatus,
} from './types';
