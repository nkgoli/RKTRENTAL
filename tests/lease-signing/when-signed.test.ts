import { describe, expect, it } from 'vitest';
import { signedTerms, whenSigned } from '@/lib/esign/when-signed';
import { leaseDraft } from '../lease-editor/fixture';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const today = {
  unitId: 'u-3a',
  startDate: d('2026-12-01'),
  endDate: d('2027-11-30'),
  term: 'FIXED' as const,
  rentCents: 150_000,
  dueDay: 1,
  lateFeeCents: 7_500,
  graceDays: 5,
  depositCents: 150_000,
  petDepositCents: 0,
  occupants: null,
  tenants: [
    { id: 't-alex', name: 'Alex Rivera' },
    { id: 't-casey', name: 'Casey Rivera' },
  ],
};
const party = (tenantId: string, expectedName: string) => ({
  ...{ role: 'TENANT', userId: `u-${tenantId}`, tenantId, expectedName },
  expectedEmail: `${tenantId}@example.test`,
});
const snapshot = {
  property: {
    ...{ id: 'p-maple', name: 'Maple Court', street: '1 Maple St' },
    ...{ city: 'Austin', state: 'TX', postalCode: '78701' },
  },
  unit: { id: 'u-3a', number: '3A' },
  startDate: '2026-12-01T00:00:00.000Z',
  endDate: '2027-11-30T00:00:00.000Z',
  monthlyRent: '1500',
  rentDueDay: 1,
  lateFee: '75.00',
  graceDays: 5,
  deposit: '1500',
  petDeposit: '0',
  occupants: null,
  parties: [
    { role: 'OWNER', userId: 'u-owner', tenantId: null, expectedName: 'Olive Owner' },
    party('t-alex', 'Alex Rivera'),
    party('t-casey', 'Casey Rivera'),
  ],
  wizard: leaseDraft({
    ...{ endOption: 'full-year', options: [] },
    ...{ tenantIds: ['t-casey', 't-alex'], primaryTenantId: 't-alex' },
  }),
};

describe('what a lease said when it was signed', () => {
  it('is left out while it still says that', () => {
    expect(whenSigned(snapshot, today)).toEqual({});
  });

  it('stands beside what has changed since', () => {
    expect(
      whenSigned(snapshot, {
        ...today,
        ...{ endDate: d('2028-11-30'), rentCents: 160_000, dueDay: 5, graceDays: 3 },
        ...{ depositCents: 175_050, occupants: 'Kit Rivera' },
      }),
    ).toEqual({
      term: 'When signed: Dec 1, 2026 – Nov 30, 2027',
      rent: 'When signed: $1,500, due on the 1st',
      lateFee: 'When signed: $75 after 5 days',
      deposit: 'When signed: $1,500',
      occupants: 'When signed: none',
      people: 'When signed: Alex Rivera, Casey Rivera',
    });
  });

  it('names the home it was signed for once it is for another one', () => {
    const moved = { ...today, unitId: 'u-4b' };
    expect(whenSigned(snapshot, moved)).toEqual({ home: 'When signed: Maple Court 3A' });
    // A house is known by its name alone, and by an address without a number.
    const propertyAddress = '1 Maple St, Austin, TX 78701';
    const wizard = { ...snapshot.wizard, propertyAddress };
    const house = { ...snapshot, unit: { id: 'u-house', number: '1' }, wizard };
    expect(whenSigned(house, moved)).toEqual({ home: 'When signed: Maple Court' });
    const flat = { ...wizard, propertyAddress: '1 Maple St, Unit 1, Austin, TX 78701' };
    expect(whenSigned({ ...house, wizard: flat }, moved).home).toBe('When signed: Maple Court 1');
    // What names no home, or not enough of it, says nothing.
    for (const change of [{ unit: undefined }, { property: null }, { unit: { id: 'u-3a' } }])
      expect(whenSigned({ ...snapshot, ...change }, moved)).toEqual({});
  });

  it('is only the part of the rent that has changed', () => {
    expect(whenSigned(snapshot, { ...today, rentCents: 160_000 })).toEqual({
      rent: 'When signed: $1,500',
    });
    expect(whenSigned(snapshot, { ...today, dueDay: 15 })).toEqual({
      rent: 'When signed: due on the 1st',
    });
  });

  it('knows how it was to go on, from what was written then', () => {
    const says = (endOption: 'full-year' | 'month-to-month', options: string[]) =>
      whenSigned({ ...snapshot, wizard: leaseDraft({ endOption, options }) }, today).term;
    expect(says('full-year', [])).toBeUndefined();
    expect(says('full-year', ['auto-renew'])).toBe(
      'When signed: Dec 1, 2026 – Nov 30, 2027, then month to month',
    );
    expect(says('month-to-month', [])).toBe('When signed: month to month from Dec 1, 2026');
  });

  it('names a deposit for pets, a day without grace, and what there was none of', () => {
    const then = { ...snapshot, petDeposit: '300', graceDays: 0, occupants: 'Kit Rivera' };
    expect(whenSigned(then, today)).toEqual({
      deposit: 'When signed: $1,500 + $300 for pets',
      lateFee: 'When signed: $75 after the due day',
      occupants: 'When signed: Kit Rivera',
      people: 'When signed: Alex Rivera, Casey Rivera, Kit Rivera',
    });
    expect(whenSigned({ ...snapshot, lateFee: '0', deposit: '0' }, today)).toEqual({
      lateFee: 'When signed: none',
      deposit: 'When signed: none',
    });
  });

  it('names who signed it where somebody has left or come since, the primary tenant first', () => {
    const [alex, casey] = today.tenants;
    const sam = { id: 't-sam', name: 'Sam Reed' };
    for (const tenants of [[alex], [alex, casey, sam], [alex, sam], []])
      expect(whenSigned(snapshot, { ...today, tenants })).toEqual({
        tenants: 'When signed: Alex Rivera and Casey Rivera',
        people: 'When signed: Alex Rivera, Casey Rivera',
      });
    // The same two people, in whatever order and however their names are written today.
    const tenants = [{ ...casey, name: 'Casey Rivera-Lee' }, alex];
    expect(whenSigned(snapshot, { ...today, tenants })).toEqual({});
  });

  it('names everybody who lived there only where those aren’t the same people any more', () => {
    const [alex, casey] = today.tenants;
    const signed = { tenants: 'When signed: Alex Rivera and Casey Rivera' };
    // Somebody named twice, as a tenant and as an occupant, is one person.
    const twice = { ...snapshot, occupants: 'Alex Rivera, Casey Rivera, Kit Rivera' };
    const { occupants } = twice;
    expect(whenSigned(twice, { ...today, tenants: [alex], occupants })).toEqual(signed);
    expect(whenSigned(twice, { ...today, tenants: [alex], occupants: 'Kit Rivera' })).toEqual({
      ...{ ...signed, occupants: `When signed: ${occupants}` },
      people: 'When signed: Alex Rivera, Casey Rivera, Kit Rivera',
    });
    // An occupant who became a tenant lived there before.
    const alone = { ...snapshot, occupants: 'casey rivera', parties: [party(alex.id, alex.name)] };
    expect(whenSigned(alone, { ...today, tenants: [casey, alex] })).toEqual({
      tenants: 'When signed: Alex Rivera',
      occupants: 'When signed: casey rivera',
    });
    const sam = { id: 't-sam', name: 'Sam Reed' };
    expect(whenSigned(alone, { ...today, tenants: [alex, casey, sam] }).people).toBe(
      'When signed: Alex Rivera, casey rivera',
    );
  });

  it('says nothing of what an older copy leaves out', () => {
    expect(whenSigned({ monthlyRent: '1450' }, today)).toEqual({ rent: 'When signed: $1,450' });
    for (const nothing of [null, undefined, [], 'text', {}])
      expect(whenSigned(nothing, today)).toEqual({});
  });

  it('is read from a lease as it is stored', () => {
    const { unitId, startDate, endDate, term, graceDays, occupants } = today;
    const lease = {
      ...{ unitId, startDate, endDate, term, graceDays, occupants },
      ...{ lateFee: '75', deposit: '1500', petDeposit: '0' },
      tenants: today.tenants.map(({ id, name }) => ({ tenantId: id, tenant: { name } })),
    };
    const rent = { rentCents: 150_000, dueDay: 1 };
    expect(signedTerms(snapshot, lease, rent)).toEqual({});
    expect(signedTerms(snapshot, { ...lease, deposit: '2000' }, rent)).toEqual({
      deposit: 'When signed: $1,500',
    });
    expect(signedTerms(snapshot, { ...lease, unitId: 'u-4b' }, rent)).toEqual({
      home: 'When signed: Maple Court 3A',
    });
    const alone = { ...lease, tenants: lease.tenants.slice(0, 1) };
    expect(signedTerms(snapshot, alone, rent)).toEqual({
      tenants: 'When signed: Alex Rivera and Casey Rivera',
      people: 'When signed: Alex Rivera, Casey Rivera',
    });
  });
});
