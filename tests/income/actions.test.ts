import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  change: vi.fn(),
  stop: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.session }));
vi.mock('@/lib/income/service', () => ({ saveIncome: mocks.save, removeIncome: mocks.remove }));
vi.mock('@/lib/income/repeats', () => ({
  saveRepeatingIncome: mocks.change,
  stopRepeatingIncome: mocks.stop,
}));

import {
  removeIncomeAction,
  saveIncomeAction,
  saveRepeatingIncomeAction,
  stopRepeatingIncomeAction,
} from '@/app/(manager)/returns/actions';
import { ExpenseError } from '@/lib/expenses/core';
import { IncomeError } from '@/lib/income/core';

const form = (over: Record<string, string> = {}) => {
  const data = new FormData();
  const fields = {
    ...{ propertyId: 'maple', category: 'LAUNDRY', amount: '240.50', receivedOn: '2026-10-15' },
    organizationId: 'theirs',
    ...over,
  };
  Object.entries(fields).forEach(([name, value]) => data.set(name, value));
  return data;
};
const income = {
  ...{ propertyId: 'maple', unitId: null, category: 'LAUNDRY', amountCents: 24_050 },
  ...{ payer: null, description: null },
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ organizationId: 'mine', role: 'MANAGER' });
});

it('saves for the organization of the manager', async () => {
  const input = { ...income, receivedOn: new Date('2026-10-15'), everyMonths: null };
  expect(await saveIncomeAction(null, form())).toEqual({ saved: true });
  expect(mocks.save).toHaveBeenLastCalledWith('mine', null, input);
  await saveIncomeAction('i1', form({ unitId: 'maple-4b', everyMonths: '3', payer: 'Coin-Op' }));
  expect(mocks.save).toHaveBeenLastCalledWith('mine', 'i1', {
    ...{ ...input, unitId: 'maple-4b', everyMonths: 3, payer: 'Coin-Op' },
  });
  await removeIncomeAction('i1');
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('mine', 'i1');
});

it('saves nothing that has a problem', async () => {
  expect(await saveIncomeAction('i1', form({ propertyId: '', amount: '0' }))).toEqual({
    problems: { propertyId: 'Choose a property.', amount: 'Enter an amount, like 250.00.' },
  });
  expect(mocks.save).not.toHaveBeenCalled();
});

it('passes on what a manager can do something about, and nothing else', async () => {
  mocks.save.mockRejectedValueOnce(new IncomeError('This income was removed.'));
  expect(await saveIncomeAction('i1', form())).toEqual({
    ...{ problems: {}, message: 'This income was removed.' },
  });
  for (const other of [new Error('connection refused'), new ExpenseError('This cost.')]) {
    mocks.save.mockRejectedValueOnce(other);
    await expect(saveIncomeAction('i1', form())).rejects.toThrow(other.message);
  }
});

it('changes income that repeats, or stops it', async () => {
  const next = { everyMonths: '12', nextOn: '2099-01-31', endsOn: '' };
  expect(await saveRepeatingIncomeAction('r1', form(next))).toEqual({ saved: true });
  expect(mocks.change).toHaveBeenLastCalledWith('mine', 'r1', {
    ...{ ...income, everyMonths: 12, nextOn: new Date('2099-01-31'), endsOn: null },
  });
  expect(await saveRepeatingIncomeAction('r1', form({ ...next, nextOn: '2020-01-31' }))).toEqual({
    problems: { nextOn: 'Choose a day that is still to come.' },
  });
  mocks.change.mockRejectedValueOnce(new IncomeError('This income no longer repeats.'));
  expect(await saveRepeatingIncomeAction('r1', form(next))).toEqual({
    ...{ problems: {}, message: 'This income no longer repeats.' },
  });
  mocks.change.mockRejectedValueOnce(new Error('connection refused'));
  await expect(saveRepeatingIncomeAction('r1', form(next))).rejects.toThrow('connection refused');
  await stopRepeatingIncomeAction('r1');
  expect(mocks.stop).toHaveBeenCalledExactlyOnceWith('mine', 'r1');
});

it('is for whoever keeps the books', async () => {
  mocks.session.mockRejectedValue(new Error('denied'));
  const next = { everyMonths: '12', nextOn: '2099-01-31', endsOn: '' };
  await expect(saveIncomeAction(null, form())).rejects.toThrow('denied');
  await expect(removeIncomeAction('i1')).rejects.toThrow('denied');
  await expect(saveRepeatingIncomeAction('r1', form(next))).rejects.toThrow('denied');
  await expect(stopRepeatingIncomeAction('r1')).rejects.toThrow('denied');
  expect(mocks.session.mock.calls).toEqual(Array(4).fill(['MONEY']));
  for (const service of [mocks.save, mocks.remove, mocks.change, mocks.stop])
    expect(service).not.toHaveBeenCalled();
});
