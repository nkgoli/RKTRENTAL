import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), search: vi.fn() }));
vi.mock('@/lib/auth/server-session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/find/search', () => ({ search: mocks.search }));
import { POST } from '@/app/(manager)/find/route';

const ask = (body: BodyInit) =>
  POST(new NextRequest('http://rocket.test/find', { method: 'POST', body }));

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ role: 'MANAGER', organizationId: 'org' });
  mocks.search.mockResolvedValue({ people: [], homes: [], files: [], one: null });
});

it('looks for what a manager typed, and keeps nothing of it', async () => {
  const answer = await ask(JSON.stringify({ q: '  alex ' }));
  expect(answer.status).toBe(200);
  expect(answer.headers.get('Cache-Control')).toBe('private, no-store');
  expect(await answer.json()).toEqual({ people: [], homes: [], files: [], one: null });
  expect(mocks.search).toHaveBeenCalledExactlyOnceWith('org', 'alex');
});

it.each([
  null,
  { role: 'TENANT', organizationId: 'org' },
  { role: 'OWNER', organizationId: 'org' },
])('is not for %j', async (session) => {
  mocks.session.mockResolvedValue(session);
  expect((await ask(JSON.stringify({ q: 'alex' }))).status).toBe(401);
  expect(mocks.search).not.toHaveBeenCalled();
});

it.each(['', 'alex', '{}', '[]', '{"q":5}', JSON.stringify({ q: 'x'.repeat(81) })])(
  'refuses %s',
  async (body) => {
    expect((await ask(body)).status).toBe(400);
    expect(mocks.search).not.toHaveBeenCalled();
  },
);
