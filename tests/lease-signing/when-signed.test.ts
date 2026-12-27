import { describe, expect, it } from 'vitest';
import { signedTerms, whenSigned } from '@/lib/esign/when-signed';
import { leaseDraft } from '../lease-editor/fixture';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const today = {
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
    const { startDate, endDate, term, graceDays, occupants } = today;
    const lease = {
      ...{ startDate, endDate, term, graceDays, occupants },
      ...{ lateFee: '75', deposit: '1500', petDeposit: '0' },
      tenants: today.tenants.map(({ id, name }) => ({ tenantId: id, tenant: { name } })),
    };
    expect(signedTerms(snapshot, lease, { rentCents: 150_000, dueDay: 1 })).toEqual({});
    expect(signedTerms(snapshot, { ...lease, deposit: '2000' }, today)).toEqual({
      deposit: 'When signed: $1,500',
    });
    const alone = { ...lease, tenants: lease.tenants.slice(0, 1) };
    expect(signedTerms(snapshot, alone, today)).toEqual({
      tenants: 'When signed: Alex Rivera and Casey Rivera',
      people: 'When signed: Alex Rivera, Casey Rivera',
    });
  });
});
