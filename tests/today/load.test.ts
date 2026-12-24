import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ homes: vi.fn(), toSign: vi.fn(), trouble: vi.fn() }));
vi.mock('@/lib/homes/load', () => ({ loadHomes: mocks.homes }));
vi.mock('@/lib/notifications/history', () => ({ emailTrouble: mocks.trouble }));
vi.mock('@/lib/db/client', () => ({ db: { leaseAgreementParty: { findMany: mocks.toSign } } }));

import { loadToday, waitingFor } from '@/lib/today/load';
import { building, home, homesOf } from '../homes/sample';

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
const viewer = (organizationId = `org-${++visit}`) => ({ organizationId, subjectId: 'jordan' });

beforeEach(() => {
  vi.useFakeTimers();
  mocks.homes.mockReset().mockResolvedValue(late(2));
  mocks.toSign.mockReset().mockResolvedValue([]);
  mocks.trouble.mockReset().mockResolvedValue(null);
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
  expect(await loadToday(me)).toEqual({
    homes: late(1),
    toSign: [],
    trouble: 'The last email failed.',
  });
  expect(await waitingFor(me)).toBe(2);
  expect(mocks.homes).toHaveBeenCalledTimes(2);
  mocks.trouble.mockResolvedValue(null);
  await loadToday(me);
  expect(await waitingFor(me)).toBe(1);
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

it('tries again when it could not be counted', async () => {
  const me = viewer();
  mocks.homes.mockRejectedValueOnce(new Error('no connection'));
  await expect(waitingFor(me)).rejects.toThrow('no connection');
  expect(await waitingFor(me)).toBe(2);
});
