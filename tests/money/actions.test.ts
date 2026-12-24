import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), money: vi.fn(), costs: vi.fn() }));
vi.mock('@/lib/auth/access', () => ({ requireManagerRole: mocks.session }));
vi.mock('@/lib/money/load', () => ({ loadMoney: mocks.money }));
vi.mock('@/lib/money/costs', () => ({ loadCosts: mocks.costs }));

import { loadCostsAction, loadMoneyAction } from '@/app/(manager)/money/actions';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ organizationId: 'mine', role: 'MANAGER' });
});

it('loads the books of the manager who asks', async () => {
  mocks.money.mockResolvedValue('books');
  expect(await loadMoneyAction()).toBe('books');
  expect(mocks.money).toHaveBeenCalledExactlyOnceWith('mine');
});

it('loads the costs behind a sum', async () => {
  mocks.costs.mockResolvedValue('costs');
  expect(await loadCostsAction('maple', 'REPAIRS', '2026-12')).toBe('costs');
  expect(mocks.costs).toHaveBeenLastCalledWith('mine', {
    propertyId: 'maple',
    kind: 'REPAIRS',
    span: '2026-12',
  });
  await loadCostsAction(null, 'TAXES', '2026');
  expect(mocks.costs).toHaveBeenLastCalledWith('mine', {
    propertyId: undefined,
    kind: 'TAXES',
    span: '2026',
  });
});

it('looks for nothing that cannot be there', async () => {
  for (const [kind, span] of [
    ['CASH', '2026-12'],
    ['TAXES', '2026-13'],
    ['TAXES', ''],
    ['TAXES', "2026' OR 1"],
  ])
    expect(await loadCostsAction(null, kind, span)).toEqual({ costs: [], more: false });
  expect(mocks.costs).not.toHaveBeenCalled();
});

it('is for managers only', async () => {
  mocks.session.mockRejectedValue(new Error('not a manager'));
  await expect(loadMoneyAction()).rejects.toThrow('not a manager');
  await expect(loadCostsAction(null, 'TAXES', '2026')).rejects.toThrow('not a manager');
  expect(mocks.money).not.toHaveBeenCalled();
  expect(mocks.costs).not.toHaveBeenCalled();
});
