import { describe, expect, it } from 'vitest';
import { homeAddress, placeText } from '@/lib/lease-create/format';
import { depositPeriodIn, landlordIn } from '@/lib/leases/landlord';
import {
  isOnLast,
  isOnStay,
  isOver,
  lastOf,
  leavesOn,
  staysIn,
  stayWith,
  type StayLease,
} from '@/lib/leases/tenancy';

const day = (date: string) => new Date(`${date}T00:00:00Z`);
const lease = (
  id: string,
  start: string,
  end: string,
  tenants: string[],
  over: Partial<StayLease> = {},
): StayLease => ({
  id,
  status: 'ENDED',
  term: 'FIXED',
  startDate: day(start),
  endDate: day(end),
  moveOutDate: null,
  tenants: tenants.map((tenantId) => ({ tenantId, joinedOn: null })),
  formerTenants: [],
  ...over,
});
const ids = (stays: StayLease[][]) => stays.map((stay) => stay.map(({ id }) => id));

describe('stays in a home', () => {
  const first = lease('a', '2024-01-01', '2024-12-31', ['ana', 'ben']);
  const second = lease('b', '2025-01-01', '2025-12-31', ['ana']);
  const third = lease('c', '2026-01-01', '2026-12-31', ['cleo'], { status: 'ACTIVE' });

  it('puts a lease and its renewals together, in the order of time', () => {
    expect(ids(staysIn([third, second, first]))).toEqual([['a', 'b'], ['c']]);
    expect(stayWith([third, second, first], 'b').map(({ id }) => id)).toEqual(['a', 'b']);
  });

  it('begins anew when somebody left in between', () => {
    const left = { ...first, moveOutDate: day('2024-10-31') };
    expect(ids(staysIn([left, second]))).toEqual([['a'], ['b']]);
    // Moving out on the last day and in again on the next is staying.
    const lastDay = { ...first, moveOutDate: day('2024-12-31') };
    expect(ids(staysIn([lastDay, second]))).toEqual([['a', 'b']]);
  });

  it('leaves out drafts and leases that were called off', () => {
    const draft = lease('d', '2026-01-01', '2026-12-31', ['ana'], { status: 'DRAFT' });
    const called = lease('e', '2026-01-01', '2026-12-31', ['ana'], {
      status: 'TERMINATED',
      moveOutDate: day('2025-12-31'),
    });
    expect(ids(staysIn([first, second, draft, called]))).toEqual([['a', 'b']]);
    expect(stayWith([draft], 'd')).toEqual([]);
    expect(stayWith([called], 'e')).toEqual([]);
    expect(stayWith([first], 'unknown')).toEqual([]);
  });

  it('counts a renewal from its first day', () => {
    const renewal = { ...second, status: 'ACTIVE' as const };
    const stay = [{ ...first, status: 'ACTIVE' as const }, renewal];
    expect(lastOf(stay, day('2024-12-31'))?.id).toBe('a');
    expect(lastOf(stay, day('2025-01-01'))?.id).toBe('b');
    // Nobody has moved in yet.
    expect(lastOf([renewal], day('2024-12-01'))?.id).toBe('b');
    expect(lastOf([], day('2024-12-01'))).toBeNull();

    expect(isOnStay(stay, 'ben')).toBe(true);
    expect(isOnStay(stay, 'cleo')).toBe(false);
    expect(isOnLast(stay, 'ben', day('2024-12-31'))).toBe(true);
    // Ben left when only Ana renewed.
    expect(isOnLast(stay, 'ben', day('2025-01-01'))).toBe(false);
    expect(isOnLast([], 'ben', day('2025-01-01'))).toBe(false);
  });

  it('is over once every lease of it is', () => {
    expect(isOver([first, second])).toBe(true);
    expect(isOver([first, { ...second, status: 'TERMINATED' }])).toBe(true);
    expect(isOver([first, { ...second, status: 'ACTIVE' }])).toBe(false);
    expect(isOver([])).toBe(false);
  });

  it('ends on the day they left, or on the one they plan to', () => {
    const today = day('2025-06-01');
    const runs = { ...second, status: 'ACTIVE' as const };
    expect(leavesOn([first, runs], today)).toBeNull();
    expect(leavesOn([first, { ...runs, moveOutDate: day('2025-09-30') }], today)).toEqual(
      day('2025-09-30'),
    );
    expect(leavesOn([first, second], day('2026-01-04'))).toEqual(day('2025-12-31'));
    const early = { ...second, moveOutDate: day('2025-11-15') };
    expect(leavesOn([first, early], day('2026-01-04'))).toEqual(day('2025-11-15'));
    expect(leavesOn([], today)).toBeNull();
  });
});

describe('the landlord a lease names', () => {
  it('is read from the finished terms', () => {
    const values = { landlord_name: ' Harbor Homes LLC ', landlord_address: '9 Cedar Row' };
    expect(landlordIn({ items: [], context: { values } })).toEqual({
      name: 'Harbor Homes LLC',
      address: '9 Cedar Row',
    });
  });

  it('is empty where the lease does not say', () => {
    const nobody = { name: '', address: '' };
    for (const terms of [
      null,
      undefined,
      'text',
      [],
      {},
      { context: null },
      { context: { values: [] } },
      { context: { values: { landlord_name: 7 } } },
    ])
      expect(landlordIn(terms)).toEqual(nobody);
  });
});

describe('how long a lease gives the landlord for the deposit', () => {
  const says = (body: string) => [
    { id: 'rent', body: 'Rent is $1,850.' },
    { id: 'back', body },
  ];
  const values = { deposit_return_period: '21 days' };

  it('is what was filled in for it, or what the template had', () => {
    const items = says('Landlord returns the deposit within 21 days.');
    expect(depositPeriodIn({ items, context: { values } })).toBe('21 days');
    expect(depositPeriodIn({ items, template: { values } })).toBe('21 days');
    expect(depositPeriodIn({ items, context: { values: {} }, template: { values } })).toBe(
      '21 days',
    );
  });

  it('counts only if the lease has it in its words', () => {
    // Somebody took the section out, or wrote another time.
    const items = says('Landlord returns the deposit within 45 days.');
    expect(depositPeriodIn({ items, context: { values } })).toBeNull();
    expect(depositPeriodIn({ context: { values } })).toBeNull();
    expect(depositPeriodIn({ items: 'text', context: { values } })).toBeNull();
    expect(depositPeriodIn({ items: says('No time.') })).toBeNull();
    for (const terms of [null, undefined, 'text', [], {}])
      expect(depositPeriodIn(terms)).toBeNull();
  });
});

describe('where a home is', () => {
  const property = {
    ...{ name: 'Maple Court', street: '1 Maple St', city: 'Austin', state: 'TX' },
    postalCode: '78701',
  };

  it('has its unit, and the name of the building where there is one', () => {
    const home = { property, number: '2A', isImplicit: false };
    expect(homeAddress(home)).toBe('1 Maple St, Unit 2A, Austin, TX 78701');
    expect(placeText(home)).toBe('Maple Court, 1 Maple St, Unit 2A, Austin, TX 78701');
  });

  it('is said once where a house goes by its street', () => {
    const house = { ...property, name: '1 Maple St' };
    expect(placeText({ property: house, number: '1', isImplicit: true })).toBe(
      '1 Maple St, Austin, TX 78701',
    );
  });
});
