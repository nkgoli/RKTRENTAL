import { describe, expect, it } from 'vitest';
import { leftOver } from '@/lib/leasing/left';

const d = (day: string) => new Date(`${day}T12:00:00.000Z`);
const now = d('2026-12-26');
const DAY = 86_400_000;

type Applied = Parameters<typeof leftOver>[0][number];
type Lease = Parameters<typeof leftOver>[1][number];
const applied = (over: Partial<Applied> = {}): Applied => ({
  ...{ status: 'REVIEW', applicantName: 'Elena Vargas', applicantEmail: 'elena@example.com' },
  ...{ promotedTenantId: null, appliedAt: d('2026-12-01') },
  ...over,
});
const alex = { id: 't-alex', name: 'Alex Rivera', email: 'alex@example.com' };
/** Signed after they applied, and begins in January. */
const lease = ({ people = [alex], ...over }: Partial<Lease> & { people?: (typeof alex)[] } = {}) =>
  ({
    ...{ status: 'ACTIVE', eSignStatus: 'SIGNED', startDate: d('2027-01-01') },
    ...{ signedAt: d('2026-12-10'), createdAt: d('2026-12-05') },
    tenants: people.map((tenant) => ({ tenant })),
    ...over,
  }) satisfies Lease;
/** Who is left, by name, and since when. */
const left = (people: Applied[], leases: Lease[]) => {
  const found = leftOver(people, leases, now);
  return found && [found.people.map((one) => one.applicantName), found.since];
};

describe('those who applied for a home that somebody else got', () => {
  it('are all who wait for an answer once a lease is signed', () => {
    const elena = applied();
    const asked = applied({
      applicantName: 'Ivo Park',
      applicantEmail: 'i@x',
      status: 'SUBMITTED',
    });
    const checked = applied({
      applicantName: 'Mei Lin',
      applicantEmail: 'm@x',
      status: 'SCREENING',
    });
    expect(left([elena, asked, checked], [lease()])).toEqual([
      ['Elena Vargas', 'Ivo Park', 'Mei Lin'],
      d('2026-12-10'),
    ]);
    // A lease that was signed elsewhere counts from the day it was written down.
    expect(left([elena], [lease({ eSignStatus: 'SIGNED_ELSEWHERE', signedAt: null })])).toEqual([
      ['Elena Vargas'],
      d('2026-12-05'),
    ]);
  });

  it('are nobody while the home can still be theirs', () => {
    const one = applied();
    expect(left([one], [])).toBeNull();
    expect(left([one], [lease({ status: 'DRAFT', eSignStatus: 'SENT' })])).toBeNull();
    expect(left([one], [lease({ eSignStatus: 'SENT' })])).toBeNull();
    expect(left([one], [lease({ status: 'ENDED' })])).toBeNull();
    expect(left([], [lease()])).toBeNull();
  });

  it('leave out whoever was told, was chosen, or lives there now', () => {
    const out = (over: Partial<Applied>) => left([applied(over)], [lease()]);
    expect(out({})).not.toBeNull();
    expect(out({ status: 'DECLINED' })).toBeNull();
    expect(out({ status: 'APPROVED' })).toBeNull();
    // They don’t want it any more themselves.
    expect(out({ status: 'WITHDRAWN' })).toBeNull();
    // The lease was written for them without choosing them first.
    expect(out({ promotedTenantId: 't-alex' })).toBeNull();
    expect(out({ applicantEmail: ' Alex@Example.com ' })).toBeNull();
    expect(out({ applicantName: 'alex rivera', applicantEmail: 'other@example.com' })).toBeNull();
    // Somebody without an email isn't everybody without one.
    const unknown = lease({ people: [{ ...alex, email: null as never }] });
    for (const applicantEmail of ['', null])
      expect(left([applied({ applicantEmail })], [unknown])).not.toBeNull();
  });

  it('leave out whoever wants it for the time after', () => {
    const running = lease({ startDate: d('2026-01-01'), signedAt: d('2025-12-20') });
    expect(left([applied()], [running])).toBeNull();
    // Written down only now, but they have lived there for a year.
    const brought = { eSignStatus: 'SIGNED_ELSEWHERE', signedAt: null, createdAt: now };
    expect(left([applied()], [lease({ ...brought, startDate: d('2026-01-01') })])).toBeNull();
    expect(left([applied()], [lease({ ...brought, startDate: d('2026-12-15') })])).toEqual([
      ['Elena Vargas'],
      d('2026-12-15'),
    ]);
    // Signed before they applied, but it hasn't begun: they came too late.
    const early = lease({ signedAt: d('2026-11-20') });
    expect(left([applied()], [early])).toEqual([['Elena Vargas'], d('2026-11-20')]);
    // The tenants who are leaving now don't make somebody one of them.
    const leaving = lease({
      ...{ startDate: d('2026-01-01'), signedAt: d('2025-12-20') },
      people: [{ id: 't-elena', name: 'Elena Vargas', email: 'elena@example.com' }],
    });
    expect(left([applied()], [leaving, lease()])).not.toBeNull();
  });

  it('count from the last lease that was signed instead', () => {
    const first = lease({ signedAt: d('2026-12-03') });
    const old = lease({ startDate: d('2025-01-01'), signedAt: d('2024-12-20') });
    expect(left([applied()], [old, lease(), first])).toEqual([['Elena Vargas'], d('2026-12-10')]);
  });

  it('are forgotten after three months', () => {
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    expect(left([applied({ appliedAt: ago(90) })], [lease()])).not.toBeNull();
    expect(left([applied({ appliedAt: new Date(ago(90).getTime() - 1) })], [lease()])).toBeNull();
  });
});
