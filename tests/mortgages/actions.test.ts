import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), save: vi.fn(), remove: vi.fn() }));
vi.mock('@/lib/auth/access', () => ({ requireManagerRole: mocks.session }));
vi.mock('@/lib/mortgages/service', () => ({
  MortgageError: class extends Error {},
  saveMortgage: mocks.save,
  removeMortgage: mocks.remove,
}));

import { removeMortgageAction, saveMortgageAction } from '@/app/(manager)/returns/actions';
import { MortgageError } from '@/lib/mortgages/service';

const form = (over: Record<string, string> = {}) => {
  const data = new FormData();
  const fields = {
    propertyId: 'maple',
    monthlyPayment: '1,850.00',
    firstPaymentOn: '2022-03-01',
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
    monthlyCents: 185_000,
    firstPaymentOn: new Date('2022-03-01'),
    lastPaymentOn: null,
    lender: null,
    amountCents: null,
    rate: null,
  };
  expect(await saveMortgageAction(null, form())).toEqual({ saved: true });
  expect(mocks.save).toHaveBeenLastCalledWith('mine', null, 'maple', input);
  expect(await saveMortgageAction('m1', form())).toEqual({ saved: true });
  expect(mocks.save).toHaveBeenLastCalledWith('mine', 'm1', 'maple', input);
  await removeMortgageAction('m1');
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('mine', 'm1');
});

it('names every problem at once and saves nothing', async () => {
  expect(await saveMortgageAction(null, form({ propertyId: '', monthlyPayment: '' }))).toEqual({
    problems: {
      propertyId: 'Choose a property.',
      monthlyPayment: 'Enter an amount, like 1,850.00.',
    },
  });
  expect(mocks.save).not.toHaveBeenCalled();
});

it('passes on what a manager can do something about, and nothing else', async () => {
  mocks.save.mockRejectedValueOnce(new MortgageError('This mortgage was removed.'));
  expect(await saveMortgageAction('m1', form())).toEqual({
    problems: {},
    message: 'This mortgage was removed.',
  });
  mocks.save.mockRejectedValueOnce(new Error('connection refused'));
  await expect(saveMortgageAction('m1', form())).rejects.toThrow('connection refused');
});

it('is for managers', async () => {
  mocks.session.mockRejectedValue(new Error('denied'));
  await expect(saveMortgageAction(null, form())).rejects.toThrow('denied');
  await expect(removeMortgageAction('m1')).rejects.toThrow('denied');
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.remove).not.toHaveBeenCalled();
});
