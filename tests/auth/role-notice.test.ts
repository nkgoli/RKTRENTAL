import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';

const verify = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/session', () => ({ SESSION_COOKIE: 'rr_session', verifySessionToken: verify }));

import { middleware } from '@/middleware';

afterEach(() => vi.restoreAllMocks());

it.each([
  ['/leases/lease-1', '/leases/lease-1'],
  ['/payments?month=2026-12&filter=late&_rsc=1x2y', '/payments?month=2026-12&filter=late'],
  ['/pay?_rsc=1x2y', '/pay'],
])('asks to sign in and then goes on to %s', async (from, next) => {
  verify.mockResolvedValue(null);
  const response = await middleware(new NextRequest(`https://rentals.example${from}`));
  const { pathname, searchParams } = new URL(response.headers.get('location')!);
  expect(pathname).toBe('/sign-in');
  expect(searchParams.get('next')).toBe(next);
});

it('leads whoever has several accounts to choose the one for the page', async () => {
  verify.mockResolvedValue({ role: 'MANAGER', several: true });
  const open = async (path: string) =>
    (await middleware(new NextRequest(`https://rentals.example${path}`))).headers.get('location');
  expect(await open('/pay?month=2026-12&_rsc=1x2y')).toBe(
    'https://rentals.example/accounts?next=%2Fpay%3Fmonth%3D2026-12',
  );
  // One of their own pages opens as always.
  expect(await open('/dashboard')).toBeNull();
});

it.each([
  ['TENANT', '/dashboard', '/home'],
  ['MANAGER', '/lease', '/dashboard'],
])(
  'explains a role redirect for %s and logs only route context',
  async (role, from, destination) => {
    verify.mockResolvedValue({ role });
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    const response = await middleware(
      new NextRequest(`https://rentals.example${from}`, {
        headers: { cookie: 'rr_session=test' },
      }),
    );
    expect(response.headers.get('location')).toBe(
      `https://rentals.example${destination}?notice=role`,
    );
    expect(log).toHaveBeenCalledWith(
      'Role access denied',
      expect.objectContaining({ pathname: from, role }),
    );
  },
);
