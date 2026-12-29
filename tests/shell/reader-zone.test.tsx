// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const refresh = vi.hoisted(() => vi.fn());
// One router for good, as in the browser.
const router = vi.hoisted(() => ({ refresh }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));
vi.mock('@/lib/auth/server-session', () => ({ getSession: async () => null }));
vi.mock('@/lib/db/client', () => ({ db: {} }));
type Frame = { children: ReactNode };
vi.mock('@/components/shell/ManagerShell', () => ({
  ManagerShell: ({ children }: Frame) => children,
}));
vi.mock('@/components/shell/TenantShell', () => ({
  TenantShell: ({ children }: Frame) => children,
}));

import AuthLayout from '@/app/(auth)/layout';
import ManagerLayout from '@/app/(manager)/layout';
import TenantLayout from '@/app/(tenant)/layout';
import { ReaderZone } from '@/components/shell/ReaderZone';

let zone = 'America/Chicago';
const real = Intl.DateTimeFormat.prototype.resolvedOptions;
vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (
  this: Intl.DateTimeFormat,
) {
  return { ...real.call(this), timeZone: zone };
});
const written = vi.spyOn(document, 'cookie', 'set');
const comeBack = () => document.dispatchEvent(new Event('visibilitychange'));

beforeEach(() => {
  zone = 'America/Chicago';
  document.cookie = 'rr_zone=; Max-Age=0; Path=/';
  written.mockClear();
  refresh.mockReset();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('tells the server where somebody reads, and asks for the page again', () => {
  expect(render(<ReaderZone />).container.innerHTML).toBe('');
  expect(written.mock.calls).toEqual([
    ['rr_zone=America/Chicago; Path=/; Max-Age=31536000; SameSite=Lax'],
  ]);
  expect(document.cookie).toContain('rr_zone=America/Chicago');
  expect(refresh).toHaveBeenCalledOnce();
});

it('does nothing where the server knows', () => {
  document.cookie = 'other=1; Path=/';
  document.cookie = 'rr_zone=America/Chicago; Path=/';
  written.mockClear();
  render(<ReaderZone />);
  comeBack();
  expect(written).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});

it('tells it again once somebody has travelled', () => {
  const { unmount } = render(<ReaderZone />);
  zone = 'America/Los_Angeles';
  comeBack();
  comeBack();
  expect(document.cookie).toContain('rr_zone=America/Los_Angeles');
  expect(written).toHaveBeenCalledTimes(2);
  expect(refresh).toHaveBeenCalledTimes(2);
  unmount();
  zone = 'America/Denver';
  comeBack();
  expect(written).toHaveBeenCalledTimes(2);
});

it.each<[string, (page: Frame) => ReactNode | Promise<ReactNode>]>([
  ['the landlord’s', ManagerLayout],
  ['the tenants’', TenantLayout],
  ['the pages to sign in', AuthLayout],
])('is on all of them: %s', async (_, Layout) => {
  const { container } = render(await Layout({ children: 'The page' }));
  expect(container.textContent).toBe('The page');
  expect(document.cookie).toContain('rr_zone=America/Chicago');
});

it('keeps it off an open line, and says nothing it doesn’t know', () => {
  vi.stubGlobal('location', { protocol: 'https:' });
  render(<ReaderZone />);
  expect(written.mock.calls).toEqual([
    ['rr_zone=America/Chicago; Path=/; Max-Age=31536000; SameSite=Lax; Secure'],
  ]);
  cleanup();
  written.mockClear();
  refresh.mockReset();
  zone = '';
  render(<ReaderZone />);
  expect(written).not.toHaveBeenCalled();
  expect(refresh).not.toHaveBeenCalled();
});
