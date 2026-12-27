import { describe, expect, it } from 'vitest';
import { lastHome, ownLeases, stayOf, whileOn, type OwnLease } from '@/lib/tenants/own-leases';

/** A lease as each of its people has it: who moved in later, out earlier, or was left out. */

const day = (date: string) => new Date(`${date}T00:00:00Z`);
const now = new Date('2026-12-26T15:00:00Z');
const lease = (id: string, start: string, end: string, change: object = {}) => ({
  ...{ id, unitId: '4B', status: 'ACTIVE' as const, term: 'FIXED' as const },
  ...{ startDate: day(start), endDate: day(end), moveOutDate: null as Date | null },
  ...change,
});
type Lease = ReturnType<typeof lease>;
/** The same leases, each with all of them as its home's. */
const home = (...leases: Lease[]) => leases.map((one) => ({ ...one, unit: { leases } }));
type Homed = ReturnType<typeof home>[number];
const on = (one: Homed, joinedOn: string | null = null, addedAt: string | null = null) => ({
  ...{ lease: one, joinedOn: joinedOn ? day(joinedOn) : null },
  addedAt: addedAt ? day(addedAt) : null,
});
const off = (one: Homed, leftOn: string, ...rest: [string?, string?]) => ({
  ...on(one, ...rest),
  leftOn: day(leftOn),
});
const own = (leases: ReturnType<typeof on>[], formerLeases: ReturnType<typeof off>[] = []) =>
  ownLeases({ leases, formerLeases }, now);
const days = ({ id, from, until, standing }: OwnLease<Homed>) =>
  [id, standing, ...[from, until].map((date) => date.toISOString().slice(0, 10))].join(' ');

describe('a tenant’s own days on a lease', () => {
  const [running] = home(lease('a', '2026-09-01', '2027-08-31'));

  it('are the lease’s own for whoever was there from the start', () => {
    expect(own([on(running)]).map(days)).toEqual(['a ACTIVE 2026-09-01 2027-08-31']);
    expect(own([on(running)])[0]).toMatchObject({ leftOn: null, since: null, monthly: false });
  });

  it('begin when somebody moved in with the others, and are theirs once they are on it', () => {
    const [later] = own([on(running, '2026-11-10', '2026-11-02')]);
    expect(days(later)).toBe('a ACTIVE 2026-11-10 2027-08-31');
    expect(later.since).toEqual(day('2026-11-02'));
    // Entered weeks after they had moved in.
    expect(own([on(running, '2026-11-10', '2026-12-20')])[0].since).toEqual(day('2026-11-10'));
    expect(own([on(running, '2026-11-10')])[0].since).toEqual(day('2026-11-10'));
    // On the first day, or before it: that is from the start.
    expect(own([on(running, '2026-09-01', '2026-08-01')])[0].since).toBeNull();
  });

  it('are over for whoever moved out, while the others stay', () => {
    const [left] = own([], [off(running, '2026-12-03')]);
    expect(days(left)).toBe('a ENDED 2026-09-01 2026-12-03');
    expect(left).toMatchObject({ status: 'ACTIVE', leftOn: day('2026-12-03') });
    // Whoever has come back is on it like everyone else.
    expect(own([on(running)], [off(running, '2026-12-03')]).map(days)).toEqual([
      'a ACTIVE 2026-09-01 2027-08-31',
    ]);
  });

  it('are over for whoever a renewal went on without', () => {
    const [before, renewal] = home(
      lease('before', '2025-12-01', '2026-11-30'),
      lease('renewal', '2026-12-01', '2027-11-30'),
    );
    expect(own([on(before)]).map(days)).toEqual(['before ENDED 2025-12-01 2026-11-30']);
    expect(own([on(before), on(renewal)]).map(days)).toEqual([
      'renewal ACTIVE 2026-12-01 2027-11-30',
      'before ENDED 2025-12-01 2026-11-30',
    ]);
    // Until it begins, nobody has left.
    const early = ownLeases({ leases: [on(before)], formerLeases: [] }, day('2026-11-30'));
    expect(early.map(days)).toEqual(['before ACTIVE 2025-12-01 2026-11-30']);
  });

  it('go from month to month as the lease does', () => {
    const [goes] = home(lease('m', '2026-03-01', '2026-03-31', { term: 'MONTHLY' }));
    expect(own([on(goes)])[0].monthly).toBe(true);
    expect(own([], [off(goes, '2026-10-05')])[0]).toMatchObject({ monthly: false });
  });

  it('put the lease that runs first, then a draft, then the last they left', () => {
    const [older, draft, last] = [
      ...home(lease('older', '2024-01-01', '2024-12-31', { status: 'ENDED' })),
      ...home(lease('draft', '2027-02-01', '2028-01-31', { status: 'DRAFT', unitId: '2A' })),
      ...home(lease('last', '2025-01-01', '2025-12-31', { unitId: '3C' })),
    ];
    expect(own([on(older), on(draft)], [off(last, '2025-06-30')]).map(({ id }) => id)).toEqual([
      'draft',
      'last',
      'older',
    ]);
  });
});

describe('what happened on a lease', () => {
  const [running] = home(lease('a', '2026-09-01', '2027-08-31'));
  const at = (one: OwnLease<Homed>) =>
    ['2026-08-20', '2026-11-01', '2026-11-02', '2026-12-03', '2026-12-04'].filter((date) =>
      whileOn(one, day(date)),
    );

  it('was theirs from when they came until they left', () => {
    expect(at(own([on(running)])[0])).toHaveLength(5);
    expect(at(own([on(running, '2026-11-10', '2026-11-02')])[0])).toEqual([
      '2026-11-02',
      '2026-12-03',
      '2026-12-04',
    ]);
    const [left] = own([], [off(running, '2026-12-03')]);
    expect(at(left)).toEqual(['2026-08-20', '2026-11-01', '2026-11-02', '2026-12-03']);
    // Their last day is theirs until its end.
    expect(whileOn(left, new Date('2026-12-03T23:59:00Z'))).toBe(true);
  });
});

describe('where somebody lived', () => {
  const ended = (change: object = {}) => ({ status: 'ENDED', ...change });
  const [first] = home(lease('first', '2024-12-01', '2025-11-30', ended()));
  const [second] = home(
    lease('second', '2025-12-01', '2026-11-30', ended({ moveOutDate: day('2026-03-15') })),
  );
  const called = { status: 'TERMINATED', moveOutDate: day('2025-12-01'), unitId: '9Z' };
  const [off1] = home(lease('off', '2025-12-01', '2026-11-30', called));
  const [draft] = home(lease('draft', '2027-02-01', '2028-01-31', { status: 'DRAFT' }));

  it('is one stay from the first day to the last, without a lease that was called off', () => {
    expect(stayOf(own([on(first), on(off1)]))).toEqual({
      from: day('2024-12-01'),
      until: day('2025-11-30'),
    });
    expect(stayOf(own([on(second), on(first)]))).toEqual({
      from: day('2024-12-01'),
      until: day('2026-03-15'),
    });
    expect(stayOf(own([on(off1), on(draft)]))).toBeNull();
    // By their own days, not by the lease's.
    const [running] = home(lease('a', '2026-09-01', '2027-08-31'));
    expect(stayOf(own([], [off(running, '2026-12-03', '2026-10-05')]))).toEqual({
      from: day('2026-10-05'),
      until: day('2026-12-03'),
    });
  });

  it('is the last home they left, and none that they still have', () => {
    const last = (...given: Parameters<typeof own>) => lastHome(own(...given), now)?.id;
    expect(last([on(first), on(second), on(off1), on(draft)])).toBe('second');
    const [running] = home(lease('a', '2026-09-01', '2027-08-31', { unitId: '2A' }));
    expect(last([on(running), on(first)])).toBe('first');
    expect(last([on(first)], [off(running, '2026-12-03')])).toBe('a');
    expect(last([on(off1)])).toBeUndefined();
    // Closed ahead of its last day: they still live there.
    const [soon] = home(lease('soon', '2026-01-01', '2026-12-31', ended()));
    expect(last([on(soon)])).toBeUndefined();
  });
});
