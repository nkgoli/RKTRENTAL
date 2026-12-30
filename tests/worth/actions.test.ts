import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ session: vi.fn(), save: vi.fn(), remove: vi.fn() }));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.session }));
vi.mock('@/lib/worth/service', () => ({ saveValue: mocks.save, removeValue: mocks.remove }));

import { removeValueAction, saveValueAction } from '@/app/(manager)/returns/actions';
import { ValueError } from '@/lib/worth/core';

const form = (over: Record<string, string> = {}) => {
  const data = new FormData();
  const fields = {
    propertyId: 'maple',
    amount: '350,000',
    valuedOn: '2026-12-24',
    source: 'Appraisal',
    organizationId: 'theirs',
    ...over,
  };
  Object.entries(fields).forEach(([name, value]) => data.set(name, value));
  return data;
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers({ now: new Date('2026-12-24T18:00:00Z'), toFake: ['Date'] });
  mocks.session.mockResolvedValue({ organizationId: 'mine', role: 'MANAGER', zone: 'UTC' });
});
afterEach(() => vi.useRealTimers());

it('saves for the organization of whoever is signed in', async () => {
  const input = {
    amountCents: 35_000_000,
    valuedOn: new Date('2026-12-24'),
    source: 'Appraisal',
  };
  expect(await saveValueAction(null, form())).toEqual({ saved: true });
  expect(mocks.save).toHaveBeenLastCalledWith('mine', null, 'maple', input);
  expect(await saveValueAction('v1', form())).toEqual({ saved: true });
  expect(mocks.save).toHaveBeenLastCalledWith('mine', 'v1', 'maple', input);
  await removeValueAction('v1');
  expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('mine', 'v1');
});

it('names every problem at once and saves nothing', async () => {
  expect(await saveValueAction(null, form({ propertyId: '', amount: '', valuedOn: '' }))).toEqual({
    problems: {
      propertyId: 'Choose a property.',
      amount: 'Enter an amount, like 350,000.',
      valuedOn: 'Enter a date.',
    },
  });
  expect(await saveValueAction(null, form({ propertyId: '' }))).toEqual({
    problems: { propertyId: 'Choose a property.' },
  });
  expect(mocks.save).not.toHaveBeenCalled();
});

it('goes by the day it is where they are', async () => {
  const tomorrow = form({ valuedOn: '2026-12-25' });
  expect(await saveValueAction(null, tomorrow)).toEqual({
    problems: { valuedOn: 'This date is in the future.' },
  });
  mocks.session.mockResolvedValue({ organizationId: 'mine', zone: 'Pacific/Kiritimati' });
  expect(await saveValueAction(null, tomorrow)).toEqual({ saved: true });
});

it('passes on what they can do something about, and nothing else', async () => {
  mocks.save.mockRejectedValueOnce(new ValueError('This value was removed.'));
  expect(await saveValueAction('v1', form())).toEqual({
    problems: {},
    message: 'This value was removed.',
  });
  mocks.save.mockRejectedValueOnce(
    new ValueError('', { valuedOn: 'This day has a value already.' }),
  );
  expect(await saveValueAction(null, form())).toEqual({
    problems: { valuedOn: 'This day has a value already.' },
  });
  mocks.save.mockRejectedValueOnce(new Error('connection refused'));
  await expect(saveValueAction('v1', form())).rejects.toThrow('connection refused');
});

it('is for those who see the money', async () => {
  mocks.session.mockRejectedValue(new Error('denied'));
  await expect(saveValueAction(null, form())).rejects.toThrow('denied');
  await expect(removeValueAction('v1')).rejects.toThrow('denied');
  expect(mocks.session).toHaveBeenCalledWith('MONEY');
  expect(mocks.save).not.toHaveBeenCalled();
  expect(mocks.remove).not.toHaveBeenCalled();
});
