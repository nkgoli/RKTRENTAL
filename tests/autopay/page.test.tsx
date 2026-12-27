// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutopayHome } from '@/lib/autopay/load';
import type { AutopayProblem } from '@/lib/autopay/settings';

/** A tenant's page for the autopay of one home. */

const fixture = vi.hoisted(() => ({
  homes: vi.fn(),
  provider: { takes: ['ach', 'card'], bankTakes: '1–2 days' } as object | null,
  asked: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({
  requireTenantRole: async () => ({ organizationId: 'org-1', tenantId: 'alex' }),
}));
vi.mock('@/lib/autopay/load', () => ({ loadAutopay: fixture.homes }));
vi.mock('@/lib/payments/provider', async (original) => ({
  ...(await original<typeof import('@/lib/payments/provider')>()),
  providerOf: async () => fixture.provider,
}));
vi.mock('@/lib/payments/methods', async (original) => ({
  ...(await original<typeof import('@/lib/payments/methods')>()),
  askAboutMethods: fixture.asked,
  savedMethods: async () => [bank],
  unconfirmedMethods: async () => [],
}));
vi.mock('@/lib/payments/settings', () => ({ cardFees: async () => () => 0 }));
vi.mock('@/lib/db/client', () => ({
  db: { organization: { findUniqueOrThrow: async () => ({ name: 'Harbor Homes' }) } },
}));
import AutopayPage from '@/app/(tenant)/pay/autopay/page';

const RENT = 185_000;
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);
const bank = { id: 'bank', type: 'ach' as const, last4: '6789', brand: null, funding: null };
const on: NonNullable<AutopayHome['on']> = {
  ...{ daysBefore: 0, shareCents: null, upToCents: RENT, wantedCents: null, failed: [] },
  method: { id: 'bank', type: 'ach', last4: '6789' } as NonNullable<AutopayHome['on']>['method'],
  next: { on: day('2027-01-01'), dueDate: day('2027-01-01'), cents: RENT },
  paused: false,
};
const home = (change: Partial<AutopayHome> = {}): AutopayHome => ({
  ...{ unitId: 'home-1', name: 'Maple Court 4B', state: 'TX', leaseId: 'lease-1' },
  ...{ leaseIds: ['lease-1'], startsOn: day('2026-09-01'), people: 1, rentCents: RENT },
  ...{ onlineOff: false, on: null, others: { cents: 0, all: false }, planned: [] },
  first: [0, 1, 3, 5].map((daysBefore) => ({
    ...{ daysBefore, on: day('2027-01-01'), dueDate: day('2027-01-01') },
    ...{ cents: RENT, openCents: RENT, rentCents: RENT, monthlyCents: RENT },
  })),
  ...change,
});
/** What `loadAutopay` says of a home whose lease takes no online payments. */
const waiting = home({ onlineOff: true, first: [], on: { ...on, paused: true, next: null } });
const show = async (asked: { home?: string; notice?: string } = {}) =>
  render(await AutopayPage({ searchParams: Promise.resolve(asked) }));
const buttons = () => screen.getAllByRole('button').map(({ textContent }) => textContent);
const sent = (pressed: string) => {
  const button = screen.getByRole<HTMLButtonElement>('button', { name: pressed });
  return Object.fromEntries(new FormData(document.querySelector('form')!, button));
};
const OFF = 'Online payments are off. Ask your property manager how to pay.';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-27T15:00:00Z'), toFake: ['Date'] });
  fixture.provider = { takes: ['ach', 'card'], bankTakes: '1–2 days' };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('a tenant’s autopay page', () => {
  it('has everything to change while somebody takes their payments', async () => {
    fixture.homes.mockResolvedValue([home({ on })]);
    await show();
    expect(buttons()).toEqual(['Save', 'Turn off']);
    expect(screen.getByRole('heading', { name: 'How early?' })).toBeTruthy();
    expect(screen.queryByText(OFF)).toBeNull();
    expect(fixture.asked).toHaveBeenCalledOnce();
  });

  it.each([
    ['their lease', () => void 0],
    ['anybody', () => void (fixture.provider = null)],
  ])('only says why it waits while online payments are off for %s', async (_, turnOff) => {
    turnOff();
    fixture.homes.mockResolvedValue([
      fixture.provider ? waiting : { ...waiting, onlineOff: false },
    ]);
    await show();
    expect(screen.getByRole('region', { name: 'Paused' }).textContent).toBe(`Paused${OFF}`);
    // There is nothing to save, and nothing to choose from.
    expect(screen.queryByRole('radio')).toBeNull();
    expect(buttons()).toEqual(['Turn off']);
    expect(sent('Turn off')).toEqual({ home: 'home-1', stop: 'yes' });
    const form = document.querySelector('form')!;
    expect([form.method, form.getAttribute('action')]).toEqual(['post', '/pay/autopay/submit']);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('says there that it could not be turned off, and nothing twice', async () => {
    fixture.homes.mockResolvedValue([waiting]);
    await show({ notice: 'failed' });
    expect(screen.getByRole('alert').textContent).toContain('Autopay could not be saved.');
    cleanup();
    // Somebody was about to save when online payments were turned off.
    await show({ notice: 'unavailable' satisfies AutopayProblem });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getAllByText(/Online payments are off/)).toHaveLength(1);
  });

  it('can’t be turned on for a lease without online payments', async () => {
    fixture.homes.mockResolvedValue([
      { ...waiting, on: null },
      home({ unitId: 'home-2', name: 'Elm Street' }),
    ]);
    await show({ home: 'home-1' });
    expect(screen.getByText('Online payments are off')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    // Another home of theirs has them.
    await show({ home: 'home-2' });
    expect(buttons()).toEqual(['Turn on autopay']);
    cleanup();
    fixture.homes.mockResolvedValue([home({ first: [] })]);
    await show();
    expect(screen.getByText('No rent to come')).toBeTruthy();
  });
});
