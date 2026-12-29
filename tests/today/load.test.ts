import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  homes: vi.fn(),
  toSign: vi.fn(),
  trouble: vi.fn(),
  online: vi.fn(),
  lease: vi.fn(),
  messages: vi.fn(),
}));
vi.mock('@/lib/homes/load', () => ({ loadHomes: mocks.homes }));
vi.mock('@/lib/messages/load', () => ({ loadWaiting: mocks.messages }));
vi.mock('@/lib/notifications/history', () => ({ emailTrouble: mocks.trouble }));
vi.mock('@/lib/payments/accounts', () => ({ onlineStep: mocks.online }));
vi.mock('@/lib/db/client', () => ({
  db: { leaseAgreementParty: { findMany: mocks.toSign }, lease: { findFirst: mocks.lease } },
}));

import { loadToday, waitingFor } from '@/lib/today/load';
import { building, home, homesOf, message, vacant } from '../homes/sample';
import { helper, manager } from '../support/team';

const late = (count: number) =>
  homesOf(
    building(
      Array.from({ length: count }, (_, index) =>
        home(`${index}a`, { state: 'late', openCents: 100, lateSince: '2026-12-01' }),
      ),
    ),
  );
let visit = 0;
/** Everybody is somebody else, so that no test finds what another left behind. */
const viewer = (organizationId = `org-${++visit}`) => ({
  ...manager(organizationId),
  subjectId: 'jordan',
});

beforeEach(() => {
  vi.useFakeTimers();
  mocks.homes.mockReset().mockResolvedValue(late(2));
  mocks.toSign.mockReset().mockResolvedValue([]);
  mocks.trouble.mockReset().mockResolvedValue(null);
  mocks.online.mockReset().mockResolvedValue(null);
  mocks.lease.mockReset().mockResolvedValue(null);
  mocks.messages.mockReset().mockResolvedValue([]);
});
afterEach(() => vi.useRealTimers());

it('counts what waits, and does so again only after a while', async () => {
  const me = viewer();
  expect(await waitingFor(me)).toBe(2);
  mocks.homes.mockResolvedValue(late(3));
  expect(await waitingFor(me)).toBe(2);
  expect(mocks.homes).toHaveBeenCalledOnce();
  vi.advanceTimersByTime(21_000);
  expect(await waitingFor(me)).toBe(3);
});

it('counts the same as the page that has just been loaded', async () => {
  const me = viewer();
  expect(await waitingFor(me)).toBe(2);
  mocks.homes.mockResolvedValue(late(1));
  mocks.trouble.mockResolvedValue('The last email failed.');
  mocks.online.mockResolvedValue({ step: 'details', due: '2027-01-15' });
  mocks.messages.mockResolvedValue([message()]);
  expect(await loadToday(me)).toEqual({
    who: { role: 'MANAGER', areas: ['REPAIRS', 'LEASING', 'MONEY'] },
    homes: late(1),
    toSign: [],
    messages: [message()],
    trouble: 'The last email failed.',
    starting: false,
    online: { step: 'details', due: '2027-01-15' },
  });
  // The rent, a message, the email, and what Stripe wants to know.
  expect(await waitingFor(me)).toBe(4);
  expect(mocks.homes).toHaveBeenCalledTimes(2);
  mocks.trouble.mockResolvedValue(null);
  mocks.online.mockResolvedValue({ step: 'new', due: null });
  mocks.messages.mockResolvedValue([]);
  await loadToday(me);
  expect(await waitingFor(me)).toBe(1);
});

it('knows who has not rented out anything yet', async () => {
  // Somebody lives in one of the homes: no need to look for older leases.
  expect((await loadToday(viewer())).starting).toBe(false);
  const next = { id: 'l', from: '2027-01-04', who: 'Mia Chen' };
  mocks.homes.mockResolvedValue(homesOf(building([vacant('1a', { starts: next })])));
  expect((await loadToday(viewer())).starting).toBe(false);
  expect(mocks.lease).not.toHaveBeenCalled();

  for (const homes of [homesOf(), homesOf(building([vacant('1a')]))]) {
    mocks.homes.mockResolvedValue(homes);
    mocks.lease.mockResolvedValue(null);
    const me = viewer();
    expect((await loadToday(me)).starting).toBe(true);
    expect(mocks.lease).toHaveBeenLastCalledWith(
      expect.objectContaining({
        where: { organizationId: me.organizationId, status: { not: 'DRAFT' } },
      }),
    );
    // All their homes are vacant again, or were archived.
    mocks.lease.mockResolvedValue({ id: 'old' });
    expect((await loadToday(viewer())).starting).toBe(false);
  }
});

it('has one count for actions and pages, which are bundled apart', async () => {
  const me = viewer();
  await waitingFor(me);
  mocks.homes.mockResolvedValue(late(1));
  vi.resetModules();
  const action = await import('@/lib/today/load');
  expect(action.loadToday).not.toBe(loadToday);
  await action.loadToday(me);
  expect(await waitingFor(me)).toBe(1);
});

it('keeps the count of one manager from the next', async () => {
  const me = viewer();
  await waitingFor(me);
  mocks.homes.mockResolvedValue(late(5));
  expect(await waitingFor({ ...me, subjectId: 'kim' })).toBe(5);
  expect(await waitingFor(viewer())).toBe(5);
  expect(await waitingFor(me)).toBe(2);
});

it('is of the day it is where somebody reads, and has a count for each place', async () => {
  vi.setSystemTime('2026-12-30T02:00:00Z');
  const me = { ...viewer(), zone: 'America/Chicago' };
  mocks.toSign.mockResolvedValue([
    {
      agreement: {
        createdAt: new Date('2026-12-30T01:00:00Z'),
        lease: { id: 'l', unitId: 'u', tenants: [{ tenant: { name: 'Alex Rivera' } }] },
      },
    },
  ]);
  const { toSign } = await loadToday(me);
  expect(toSign).toMatchObject([{ sent: '2026-12-29' }]);
  expect(mocks.homes.mock.lastCall![0]).toMatchObject({ zone: 'America/Chicago' });
  expect(mocks.messages.mock.lastCall![1]).toMatchObject({ zone: 'America/Chicago' });
  const { toSign: inUtc } = await loadToday({ ...me, zone: undefined });
  expect(inUtc).toMatchObject([{ sent: '2026-12-30' }]);

  mocks.homes.mockResolvedValue(late(5));
  expect(await waitingFor(me)).toBe(2);
  expect(await waitingFor({ ...me, zone: 'Asia/Tokyo' })).toBe(5);
  expect(await waitingFor(me)).toBe(2);
});

it('is no helper’s business how far the company is set up', async () => {
  const books = { ...helper('org-books', 'MONEY'), subjectId: 'kim' };
  mocks.trouble.mockResolvedValue('The last email failed.');
  mocks.online.mockResolvedValue({ step: 'details', due: null });
  mocks.homes.mockResolvedValue(homesOf(building([vacant('1A')])));
  expect(await loadToday(books)).toMatchObject({
    who: { role: 'HELPER', areas: ['MONEY'] },
    trouble: null,
    online: null,
    starting: false,
  });
  expect(mocks.homes).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ organizationId: 'org-books', role: 'HELPER', areas: ['MONEY'] }),
    expect.any(Date),
    expect.anything(),
  );
  for (const mock of [mocks.trouble, mocks.online, mocks.lease, mocks.messages])
    expect(mock).not.toHaveBeenCalled();
});

it('has what tenants wrote for whoever answers them', async () => {
  mocks.messages.mockResolvedValue([message()]);
  for (const area of ['REPAIRS', 'LEASING'] as const) {
    const { messages } = await loadToday({ ...helper(`org-${area}`, area), subjectId: 'kim' });
    expect(messages).toEqual(area === 'LEASING' ? [message()] : []);
  }
  expect(mocks.messages).toHaveBeenCalledExactlyOnceWith(
    { organizationId: 'org-LEASING', id: 'kim' },
    expect.objectContaining({ now: expect.any(Date) }),
  );
});

it('counts anew for a helper who was given something else to do', async () => {
  const kim = { ...helper('org-kim', 'MONEY'), subjectId: 'kim' };
  expect(await waitingFor(kim)).toBe(2);
  mocks.homes.mockResolvedValue(late(4));
  expect(await waitingFor(kim)).toBe(2);
  await waitingFor({ ...kim, areas: ['REPAIRS'] });
  expect(mocks.homes).toHaveBeenCalledTimes(2);
  expect(mocks.homes.mock.lastCall![0]).toMatchObject({ areas: ['REPAIRS'] });
});

it('tries again when it could not be counted', async () => {
  const me = viewer();
  mocks.homes.mockRejectedValueOnce(new Error('no connection'));
  await expect(waitingFor(me)).rejects.toThrow('no connection');
  expect(await waitingFor(me)).toBe(2);
});
