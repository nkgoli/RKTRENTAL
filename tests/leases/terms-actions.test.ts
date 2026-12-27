import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LeaseServiceError } from '@/lib/leases/error';

const mocks = vi.hoisted(() => ({
  update: vi.fn(),
  remove: vi.fn(),
  area: vi.fn(),
  areas: null as null | string[],
}));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async (...areas: string[]) => {
    mocks.area(...areas);
    return {
      ...{ organizationId: 'org', subjectId: 'me', name: 'Morgan' },
      ...(mocks.areas ? { role: 'HELPER', areas: mocks.areas } : { role: 'MANAGER', areas: [] }),
    };
  },
}));
vi.mock('@/lib/leases/terms', () => ({
  OwedChanges: class OwedChanges extends Error {
    constructor(
      readonly before: number,
      readonly after: number,
    ) {
      super();
    }
  },
  updateLeaseTerms: mocks.update,
  removeRentChange: mocks.remove,
}));
const { changeTermsAction, removeRentChangeAction } =
  await import('@/app/(manager)/leases/terms-actions');
const { OwedChanges } = await import('@/lib/leases/terms');

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const change = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return changeTermsAction('lease', form);
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.areas = null;
});

describe('changing the terms of a lease', () => {
  it('saves what is named, for whoever does the leases', async () => {
    expect(await change({ monthlyRent: '$1,600', from: '2027-05-01' })).toEqual({ saved: true });
    expect(mocks.area).toHaveBeenCalledWith('LEASING');
    const options = { from: d('2027-05-01'), signatures: 'ask', confirmed: false };
    expect(mocks.update.mock.calls).toEqual([
      [
        ...['org', 'lease', { monthlyRent: '1600.00' }, undefined, undefined],
        { ...options, actorName: 'Morgan' },
      ],
    ]);
    await change({ deposit: '2000', signatures: 'keep', confirmed: 'yes' });
    expect(mocks.update.mock.lastCall!.slice(2)).toEqual([
      ...[{ deposit: '2000.00' }, undefined, undefined],
      { from: null, signatures: 'keep', confirmed: true, actorName: 'Morgan' },
    ]);
  });

  it('saves nothing that can’t be read', async () => {
    expect(await change({ monthlyRent: '', graceDays: '99' })).toEqual({
      problems: {
        ...{ monthlyRent: 'Enter the rent.', graceDays: 'Enter 0 to 31 days.' },
        from: 'Choose a day.',
      },
    });
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it('tells what somebody would owe, but only to whoever sees the books', async () => {
    const asks = () => mocks.update.mockRejectedValueOnce(new OwedChanges(0, 30_000));
    asks();
    expect(await change({ lateFee: '50' })).toEqual({ owed: { before: 0, after: 30_000 } });
    mocks.areas = ['LEASING'];
    asks();
    expect(await change({ lateFee: '50' })).toEqual({ owed: null });
    mocks.areas = ['LEASING', 'MONEY'];
    asks();
    expect(await change({ lateFee: '50' })).toMatchObject({ owed: { after: 30_000 } });
  });

  it('says what is in the way beside its field, and hides no failure', async () => {
    mocks.update.mockRejectedValueOnce(new LeaseServiceError('Choose one.', 'signatures'));
    expect(await change({ lateFee: '50' })).toEqual({ problems: { signatures: 'Choose one.' } });
    mocks.update.mockRejectedValueOnce(new LeaseServiceError('Lease not found.'));
    expect(await change({ lateFee: '50' })).toEqual({ problems: {}, message: 'Lease not found.' });
    mocks.update.mockRejectedValueOnce(new Error('no database'));
    await expect(change({ lateFee: '50' })).rejects.toThrow('no database');
  });
});

describe('taking a planned rent back', () => {
  it('names the day it was planned for', async () => {
    expect(await removeRentChangeAction('lease', '2027-05-01')).toEqual({ saved: true });
    expect(mocks.area).toHaveBeenCalledWith('LEASING');
    expect(mocks.remove.mock.calls).toEqual([['org', 'lease', d('2027-05-01'), 'Morgan']]);
  });

  it('says so when it is not planned any more', async () => {
    const message = 'This change is not planned any more.';
    mocks.remove.mockRejectedValueOnce(new LeaseServiceError(message));
    expect(await removeRentChangeAction('lease', '2027-05-01')).toEqual({ problems: {}, message });
    expect(await removeRentChangeAction('lease', 'May')).toEqual({ problems: {}, message });
    expect(mocks.remove).toHaveBeenCalledOnce();
  });
});
