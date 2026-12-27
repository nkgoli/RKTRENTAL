import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LeaseServiceError } from '@/lib/leases/error';

const mocks = vi.hoisted(() => ({
  change: vi.fn(),
  homes: vi.fn(),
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
vi.mock('@/lib/leases/home', () => ({
  OwedElsewhere: class OwedElsewhere extends Error {
    constructor(readonly owed: object[]) {
      super();
    }
  },
  changeHome: mocks.change,
  homesToChoose: mocks.homes,
}));
const { changeHomeAction, homesToChooseAction } =
  await import('@/app/(manager)/leases/home-actions');
const { OwedElsewhere } = await import('@/lib/leases/home');

const change = (fields: Record<string, string>) => {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.set(name, value);
  return changeHomeAction('lease', form);
};

beforeEach(() => {
  vi.resetAllMocks();
  mocks.areas = null;
});

describe('changing the home of a lease', () => {
  it('names the homes there are, for whoever does the leases', async () => {
    const found = { from: 'Maple Court 4B', buildings: [], rent: null };
    mocks.homes.mockResolvedValue(found);
    expect(await homesToChooseAction('lease')).toBe(found);
    expect(mocks.homes).toHaveBeenCalledExactlyOnceWith('org', 'lease');
    expect(mocks.area).toHaveBeenCalledExactlyOnceWith('LEASING');
  });

  it('saves what was chosen, and asks first wherever that isn’t said', async () => {
    expect(await change({ home: 'unit' })).toEqual({ saved: true });
    expect(mocks.area).toHaveBeenCalledExactlyOnceWith('LEASING');
    const asks = { signatures: 'ask', swap: null, listed: false, confirmed: false };
    expect(mocks.change.mock.calls).toEqual([
      ['org', 'lease', 'unit', { ...asks, actorName: 'Morgan' }],
    ]);
    await change({
      ...{ home: 'unit', swap: 'theirs', signatures: 'keep', listed: 'on', confirmed: 'yes' },
    });
    expect(mocks.change.mock.lastCall![3]).toEqual({
      ...{ signatures: 'keep', swap: 'theirs', listed: true, confirmed: true, actorName: 'Morgan' },
    });
  });

  it('saves nothing without a home', async () => {
    const problems = { home: 'Choose a home.' };
    expect(await change({ swap: 'theirs' })).toEqual({ problems });
    expect(await change({ home: '', swap: 'theirs' })).toEqual({ problems });
    expect(mocks.change).not.toHaveBeenCalled();
  });

  it('tells what somebody would owe, but only to whoever sees the books', async () => {
    const owed = [{ name: 'Kim Lee', before: 0, after: 140_000 }];
    const asks = () => mocks.change.mockRejectedValueOnce(new OwedElsewhere(owed));
    asks();
    expect(await change({ home: 'unit' })).toEqual({ owed });
    mocks.areas = ['LEASING'];
    asks();
    expect(await change({ home: 'unit' })).toEqual({ owed: null });
    mocks.areas = ['LEASING', 'MONEY'];
    asks();
    expect(await change({ home: 'unit' })).toEqual({ owed });
  });

  it('says what is in the way beside its field, and hides no failure', async () => {
    const message = 'Kim Lee has a lease here since Jan 1, 2027.';
    mocks.change.mockRejectedValueOnce(new LeaseServiceError(message, 'home'));
    expect(await change({ home: 'unit' })).toEqual({ problems: { home: message } });
    mocks.change.mockRejectedValueOnce(new LeaseServiceError('This has changed.'));
    expect(await change({ home: 'unit' })).toEqual({ problems: {}, message: 'This has changed.' });
    mocks.change.mockRejectedValueOnce(new Error('no database'));
    await expect(change({ home: 'unit' })).rejects.toThrow('no database');
  });
});
