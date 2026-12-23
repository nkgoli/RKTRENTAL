import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), save: vi.fn(), remove: vi.fn() }));
vi.mock('@/lib/auth/access', () => ({ requireManagerRole: mocks.session }));
vi.mock('@/lib/expenses/service', () => ({
  ExpenseError: class extends Error {},
  saveExpense: mocks.save,
  removeExpense: mocks.remove,
}));

import { removeExpenseAction, saveExpenseAction } from '@/app/(manager)/returns/actions';
import { ExpenseError } from '@/lib/expenses/service';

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
});

it('saves for the organization of the manager', async () => {
  const input = {
    propertyId: 'maple',
    category: 'REPAIRS',
    amountCents: 25_000,
    occurredOn: new Date('2026-10-15'),
    vendor: null,
    description: null,
  };
  expect(await saveExpenseAction(null, form())).toEqual({ saved: true });
  expect(mocks.save).toHaveBeenLastCalledWith('mine', null, input);
  expect(await saveExpenseAction('e1', form())).toEqual({ saved: true });
  expect(mocks.save).toHaveBeenLastCalledWith('mine', 'e1', input);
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

it('is for managers', async () => {
  mocks.session.mockRejectedValue(new Error('denied'));
  await expect(saveExpenseAction(null, form())).rejects.toThrow('denied');
  await expect(removeExpenseAction('e1')).rejects.toThrow('denied');
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.remove).not.toHaveBeenCalled();
});
