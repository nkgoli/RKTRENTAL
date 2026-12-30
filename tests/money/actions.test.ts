import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  money: vi.fn(),
  costs: vi.fn(),
  income: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.session }));
vi.mock('@/lib/money/load', () => ({ loadMoney: mocks.money }));
vi.mock('@/lib/money/entries', () => ({
  loadCosts: mocks.costs,
  loadOtherIncome: mocks.income,
}));

import { loadCostsAction, loadIncomeAction, loadMoneyAction } from '@/app/(manager)/money/actions';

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

it('loads the other income behind one', async () => {
  mocks.income.mockResolvedValue('laundry');
  expect(await loadIncomeAction('maple', 'LAUNDRY', '2026-12')).toBe('laundry');
  expect(mocks.income).toHaveBeenCalledExactlyOnceWith('mine', {
    propertyId: 'maple',
    kind: 'LAUNDRY',
    span: '2026-12',
  });
  expect(mocks.costs).not.toHaveBeenCalled();
});

it('looks for nothing that cannot be there', async () => {
  const none = { entries: [], more: false };
  for (const [kind, span] of [
    ['CASH', '2026-12'],
    ['TAXES', '2026-13'],
    ['TAXES', ''],
    ['TAXES', "2026' OR 1"],
  ])
    expect(await loadCostsAction(null, kind, span)).toEqual(none);
  // Each has kinds of its own.
  expect(await loadCostsAction(null, 'LAUNDRY', '2026')).toEqual(none);
  expect(await loadIncomeAction(null, 'TAXES', '2026')).toEqual(none);
  expect(await loadIncomeAction(null, 'LAUNDRY', '2026-13')).toEqual(none);
  expect(mocks.costs).not.toHaveBeenCalled();
  expect(mocks.income).not.toHaveBeenCalled();
});

it('is for managers only', async () => {
  mocks.session.mockRejectedValue(new Error('not a manager'));
  await expect(loadMoneyAction()).rejects.toThrow('not a manager');
  await expect(loadCostsAction(null, 'TAXES', '2026')).rejects.toThrow('not a manager');
  await expect(loadIncomeAction(null, 'LAUNDRY', '2026')).rejects.toThrow('not a manager');
  for (const load of [mocks.money, mocks.costs, mocks.income]) expect(load).not.toHaveBeenCalled();
});
