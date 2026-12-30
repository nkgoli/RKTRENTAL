import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
  change: vi.fn(),
  stop: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.session }));
vi.mock('@/lib/expenses/service', () => ({
  saveExpense: mocks.save,
  removeExpense: mocks.remove,
}));
vi.mock('@/lib/expenses/repeats', () => ({
  saveRepeating: mocks.change,
  stopRepeating: mocks.stop,
}));

import {
  removeExpenseAction,
  saveExpenseAction,
  saveRepeatingAction,
  stopRepeatingAction,
} from '@/app/(manager)/returns/actions';
import { ExpenseError } from '@/lib/expenses/core';

const form = (over: Record<string, string> = {}) => {
  const data = new FormData();
  const fields = {
    propertyId: 'maple',
    category: 'REPAIRS',
    amount: '250.00',
    occurredOn: '2026-10-15',
    organizationId: 'theirs',
    ...over,
  };
  Object.entries(fields).forEach(([name, value]) => data.set(name, value));
  return data;
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ organizationId: 'mine', role: 'MANAGER' });
  mocks.save.mockResolvedValue('e1');
});

it('saves for the organization of the manager', async () => {
  const input = {
    propertyId: 'maple',
    unitId: null,
    category: 'REPAIRS',
    amountCents: 25_000,
    occurredOn: new Date('2026-10-15'),
    vendor: null,
    description: null,
    everyMonths: null,
  };
  // Its receipts are added to it by its id.
  expect(await saveExpenseAction(null, form())).toEqual({ saved: true, id: 'e1' });
  expect(mocks.save).toHaveBeenLastCalledWith('mine', null, input);
  expect(await saveExpenseAction('e1', form({ everyMonths: '3' }))).toEqual({
    saved: true,
    id: 'e1',
  });
  expect(mocks.save).toHaveBeenLastCalledWith('mine', 'e1', { ...input, everyMonths: 3 });
  await saveExpenseAction('e1', form({ unitId: 'maple-4b' }));
  expect(mocks.save).toHaveBeenLastCalledWith('mine', 'e1', { ...input, unitId: 'maple-4b' });
  await removeExpenseAction('e1');
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('mine', 'e1');
});

it('saves nothing that has a problem', async () => {
  expect(await saveExpenseAction('e1', form({ propertyId: '', amount: '0' }))).toEqual({
    problems: { propertyId: 'Choose a property.', amount: 'Enter an amount, like 250.00.' },
  });
  expect(mocks.save).not.toHaveBeenCalled();
});

it('passes on what a manager can do something about, and nothing else', async () => {
  mocks.save.mockRejectedValueOnce(new ExpenseError('This expense was removed.'));
  expect(await saveExpenseAction('e1', form())).toEqual({
    problems: {},
    message: 'This expense was removed.',
  });
  mocks.save.mockRejectedValueOnce(new Error('connection refused'));
  await expect(saveExpenseAction('e1', form())).rejects.toThrow('connection refused');
});

it('changes a cost that repeats, or stops it', async () => {
  const next = { everyMonths: '12', nextOn: '2099-01-31', endsOn: '' };
  expect(await saveRepeatingAction('r1', form(next))).toEqual({ saved: true });
  expect(mocks.change).toHaveBeenLastCalledWith('mine', 'r1', {
    propertyId: 'maple',
    unitId: null,
    category: 'REPAIRS',
    amountCents: 25_000,
    vendor: null,
    description: null,
    everyMonths: 12,
    nextOn: new Date('2099-01-31'),
    endsOn: null,
  });
  expect(await saveRepeatingAction('r1', form({ ...next, nextOn: '2020-01-31' }))).toEqual({
    problems: { nextOn: 'Choose a day that is still to come.' },
  });
  mocks.change.mockRejectedValueOnce(new ExpenseError('This cost no longer repeats.'));
  expect(await saveRepeatingAction('r1', form(next))).toEqual({
    problems: {},
    message: 'This cost no longer repeats.',
  });
  mocks.change.mockRejectedValueOnce(new Error('connection refused'));
  await expect(saveRepeatingAction('r1', form(next))).rejects.toThrow('connection refused');
  await stopRepeatingAction('r1');
  expect(mocks.stop).toHaveBeenCalledExactlyOnceWith('mine', 'r1');
});

it('is for managers', async () => {
  mocks.session.mockRejectedValue(new Error('denied'));
  await expect(saveExpenseAction(null, form())).rejects.toThrow('denied');
  await expect(removeExpenseAction('e1')).rejects.toThrow('denied');
  await expect(saveRepeatingAction('r1', form())).rejects.toThrow('denied');
  await expect(stopRepeatingAction('r1')).rejects.toThrow('denied');
  for (const service of [mocks.save, mocks.remove, mocks.change, mocks.stop])
    expect(service).not.toHaveBeenCalled();
});
