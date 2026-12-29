import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ jar: new Map<string, string>(), user: vi.fn() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: (name: string) => {
      const value = mocks.jar.get(name);
      return value === undefined ? undefined : { name, value };
    },
  }),
}));
vi.mock('@/lib/db/client', () => ({ db: { user: { findFirst: mocks.user } } }));

import { personOf } from '@/lib/auth/person';
import { getSession } from '@/lib/auth/server-session';
import { createSessionToken, SESSION_COOKIE } from '@/lib/auth/session';

const updatedAt = new Date('2026-12-01T00:00:00Z');
const jordan = {
  ...{ id: 'jordan', organizationId: 'org', email: 'jordan@example.com', name: 'Jordan Mills' },
  ...{ role: 'MANAGER', areas: [], updatedAt, tenant: null },
};

beforeEach(async () => {
  vi.stubEnv('ROCKETRENTAL_AUTH_SECRET', 'test-session-secret-that-is-long-enough-to-use');
  mocks.jar.clear();
  mocks.user.mockReset().mockResolvedValue(jordan);
  const token = await createSessionToken({
    ...{ subjectId: 'jordan', organizationId: 'org', authVersion: updatedAt.getTime() },
    ...{ email: jordan.email, name: jordan.name, role: 'MANAGER' },
  });
  mocks.jar.set(SESSION_COOKIE, token);
});

it('has the time zone that the browser named', async () => {
  mocks.jar.set('rr_zone', 'America/Chicago');
  const session = await getSession();
  expect(session).toMatchObject({ subjectId: 'jordan', zone: 'America/Chicago' });
  expect(personOf(session!)).toEqual({
    ...{ organizationId: 'org', side: 'LANDLORD', id: 'jordan', name: 'Jordan Mills' },
    zone: 'America/Chicago',
  });
  expect(personOf({ ...session!, role: 'TENANT', tenantId: 'alex' })).toEqual({
    ...{ organizationId: 'org', side: 'TENANT', id: 'alex', name: 'Jordan Mills' },
    zone: 'America/Chicago',
  });
});

it('is as good without one, or with one that doesn’t exist', async () => {
  expect(await getSession()).toMatchObject({ subjectId: 'jordan', zone: undefined });
  mocks.jar.set('rr_zone', 'Mars/Base');
  expect(await getSession()).toMatchObject({ subjectId: 'jordan', zone: undefined });
});

it('is nobody’s because of a time zone alone', async () => {
  mocks.jar.set('rr_zone', 'America/Chicago');
  mocks.user.mockResolvedValue(null);
  expect(await getSession()).toBeNull();
  mocks.jar.delete(SESSION_COOKIE);
  expect(await getSession()).toBeNull();
});
