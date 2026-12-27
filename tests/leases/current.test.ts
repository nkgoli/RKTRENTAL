import { describe, expect, it } from 'vitest';
import {
  currentLease,
  currentPerHome,
  endsWithin,
  goOnTogether,
  hasEnded,
  homesOf,
  isFormerLease,
  isPastLease,
  isTakenOver,
  joinedLater,
  lastDay,
  monthlySince,
  neverStarted,
  nextLeases,
  nextStart,
  nextStarts,
  rentPeriods,
  rents,
  runningLease,
  runsThrough,
  spanOf,
  type LeaseTermName,
} from '../../src/lib/leases/current';
import { leavingDates, leavingProblem } from '../../src/lib/leases/close';
import { freeAfter, startAfter } from '../../src/lib/leases/next';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const noon = (iso: string) => new Date(`${iso}T12:00:00.000Z`);
const lease = (id: string, start: string, end: string, unitId = 'home', status = 'ACTIVE') => ({
  id,
  unitId,
  status,
  startDate: day(start),
  endDate: day(end),
  term: 'FIXED' as LeaseTermName,
});
/** The same lease, going on from month to month after its end date. */
const goingOn = (...args: Parameters<typeof lease>) => ({
  ...lease(...args),
  term: 'FIXED_THEN_MONTHLY' as const,
});
const month = (from: string, closes: string) => ({
  ...lease('monthly', from, closes),
  term: 'MONTHLY' as const,
});

describe('which lease counts', () => {
  const first = lease('first', '2025-12-01', '2026-11-30');
  const renewal = lease('renewal', '2026-12-01', '2027-11-30');
  const at = (date: string, leases = [renewal, first]) => currentLease(leases, noon(date))?.id;

  it('is the one running today, through its last day', () => {
    expect(at('2026-10-01')).toBe('first');
    expect(at('2026-11-30')).toBe('first');
    expect(at('2026-12-01')).toBe('renewal');
    expect(hasEnded(first, noon('2026-11-30'))).toBe(false);
    expect(hasEnded(first, noon('2026-12-01'))).toBe(true);
  });

  it('is the last to have started between two leases and after the last one', () => {
    const later = lease('later', '2027-02-01', '2028-01-31');
    expect(at('2027-01-10', [first, later])).toBe('first');
    expect(at('2029-01-01')).toBe('renewal');
  });

  it('is the next to start when none has', () => {
    expect(at('2025-01-01')).toBe('first');
    expect(currentLease([], noon('2026-01-01'))).toBeNull();
  });

  it('ends on the day of an early move-out, whatever dates were signed', () => {
    const ended = { ...first, status: 'ENDED' };
    expect(lastDay({ ...ended, moveOutDate: day('2026-06-15') })).toEqual(day('2026-06-15'));
    expect(lastDay({ ...ended, moveOutDate: day('2027-01-15') })).toEqual(day('2026-11-30'));
    expect(lastDay(ended)).toEqual(day('2026-11-30'));
    // A planned move-out has not happened yet.
    expect(lastDay({ ...first, moveOutDate: day('2026-06-15') })).toEqual(day('2026-11-30'));
  });

  it('has a home behind it only when somebody lived there under it', () => {
    const now = noon('2027-03-01');
    const ended = { ...first, status: 'ENDED' };
    expect([neverStarted(ended), isFormerLease(ended, now)]).toEqual([false, true]);
    // Signed, and called off before its first day.
    const off = { ...renewal, status: 'TERMINATED', moveOutDate: renewal.startDate };
    expect([neverStarted(off), isFormerLease(off, now)]).toEqual([true, false]);
    // Moved in and out again on the same day.
    const brief = { ...off, status: 'ENDED' };
    expect([neverStarted(brief), isFormerLease(brief, now)]).toEqual([false, true]);
    // A lease that has yet to begin, or is still running, is neither.
    expect([neverStarted(renewal), isFormerLease(renewal, now)]).toEqual([false, false]);
    // Closed ahead of the date it was written for: over once that day comes.
    expect(isFormerLease(ended, noon('2026-11-29'))).toBe(false);
  });

  it('is the one that goes on, until another takes over its home', () => {
    const on = goingOn('on', '2025-12-01', '2026-11-30');
    expect(at('2027-08-01', [on])).toBe('on');
    expect(at('2026-12-31', [on, lease('later', '2027-01-01', '2027-12-31')])).toBe('on');
    expect(at('2027-01-01', [on, lease('later', '2027-01-01', '2027-12-31')])).toBe('later');
    // Not even once that one has ended does it come back.
    expect(at('2028-01-01', [on, lease('later', '2027-01-01', '2027-12-31')])).toBe('later');
    // One that is over by its date gives way to one that runs somewhere else.
    const moved = goingOn('moved', '2025-06-01', '2026-05-31', 'other-home');
    expect(at('2026-12-15', [first, moved])).toBe('moved');
    expect(runningLease([first], noon('2026-12-01'))).toBeNull();
    expect(runningLease([on], noon('2025-11-30'))).toBeNull();
  });

  it('counts one lease for each home', () => {
    const other = lease('other', '2026-01-01', '2026-12-31', 'other-home');
    expect(currentPerHome([first, renewal, other], noon('2026-12-22')).map(({ id }) => id)).toEqual(
      ['renewal', 'other'],
    );
  });
});

describe('what follows a lease', () => {
  const first = lease('first', '2025-12-01', '2026-11-30');
  const renewal = lease('renewal', '2026-12-01', '2027-11-30');

  it('is the next active lease of the same home', () => {
    const leases = [
      lease('third', '2027-12-01', '2028-11-30'),
      renewal,
      first,
      lease('draft', '2026-12-01', '2027-11-30', 'home', 'DRAFT'),
      lease('elsewhere', '2026-12-01', '2027-11-30', 'other-home'),
    ];
    const next = nextLeases(leases);
    expect(next.get('first')?.id).toBe('renewal');
    expect(next.get('renewal')?.id).toBe('third');
    expect([...next.keys()]).toEqual(['first', 'renewal']);
  });

  it('makes a lease history once it has started', () => {
    expect(isPastLease(first, renewal, noon('2026-11-30'))).toBe(false);
    expect(isPastLease(first, renewal, noon('2026-12-01'))).toBe(true);
    // Over by date alone, someone still lives there until a move-out is recorded.
    expect(isPastLease(first, undefined, noon('2027-06-01'))).toBe(false);
    expect(isPastLease({ status: 'TERMINATED' }, undefined)).toBe(true);
    expect(isPastLease({ status: 'DRAFT' }, renewal, noon('2027-06-01'))).toBe(false);
  });
});

describe('a lease that goes on from month to month', () => {
  const fixed = lease('fixed', '2025-12-01', '2026-11-30');
  const on = goingOn('on', '2025-12-01', '2026-11-30');
  const monthly = month('2026-03-15', '2026-03-31');

  it('is never over by its date', () => {
    const later = noon('2027-06-01');
    expect([fixed, on, monthly].map((l) => hasEnded(l, later))).toEqual([true, false, false]);
    // Its term still ends, and there is time to renew it. One without an end has none.
    const soon = noon('2026-11-10');
    expect([fixed, on].map((l) => endsWithin(l, 60, soon))).toEqual([true, true]);
    expect([fixed, on].map((l) => endsWithin(l, 60, later))).toEqual([false, false]);
    expect(endsWithin(monthly, 60, noon('2026-03-20'))).toBe(false);
  });

  it('says since when', () => {
    const since = (l: typeof on | typeof monthly | typeof fixed, now: string, next?: string) =>
      monthlySince(l, noon(now), next ? day(next) : null);
    expect(since(on, '2026-11-30')).toBeNull();
    expect(since(on, '2026-12-01')).toEqual(day('2026-12-01'));
    expect(since(monthly, '2026-03-15')).toEqual(day('2026-03-15'));
    expect(since(fixed, '2027-01-01')).toBeNull();
    // The next lease has taken the home over.
    expect(since(on, '2027-01-31', '2027-02-01')).toEqual(day('2026-12-01'));
    expect(since(on, '2027-02-01', '2027-02-01')).toBeNull();
  });

  it('runs until they move out, or the day before the next lease', () => {
    expect(runsThrough(fixed, null)).toEqual(day('2026-11-30'));
    expect(runsThrough(fixed, day('2027-02-01'))).toEqual(day('2026-11-30'));
    expect(runsThrough(on, null)).toBeNull();
    expect(runsThrough(on, day('2027-02-01'))).toEqual(day('2027-01-31'));
    const planned = { ...on, moveOutDate: day('2027-01-15') };
    expect(runsThrough(planned, null)).toEqual(day('2027-01-15'));
    expect(runsThrough(planned, day('2027-01-01'))).toEqual(day('2026-12-31'));
    // Planned for before the end date, it is not over sooner until it has happened.
    expect(runsThrough({ ...on, moveOutDate: day('2026-10-15') }, null)).toEqual(day('2026-11-30'));
    const closed = { ...on, status: 'ENDED' };
    expect(runsThrough({ ...closed, moveOutDate: day('2027-01-15') }, day('2027-03-01'))).toEqual(
      day('2027-01-15'),
    );
    expect(lastDay({ ...closed, moveOutDate: day('2027-01-15') })).toEqual(day('2027-01-15'));
    // Closed together with the one that renewed it: nobody moved out of it.
    expect(runsThrough({ ...closed, moveOutDate: null }, day('2027-03-01'))).toEqual(
      day('2027-02-28'),
    );
    expect(runsThrough({ ...closed, moveOutDate: null }, null)).toEqual(day('2026-11-30'));
  });

  it('has rent for its term and for the months it went on', () => {
    const term = { from: day('2025-12-01'), until: day('2026-11-30') };
    expect(rentPeriods(fixed)).toEqual([term]);
    expect(rentPeriods(on)).toEqual([term, { from: day('2026-12-01'), until: null }]);
    expect(rentPeriods(on, day('2027-02-01'))).toEqual([
      term,
      { from: day('2026-12-01'), until: day('2027-01-31') },
    ]);
    // Nobody was charged for the months in between.
    expect(rentPeriods({ ...on, monthlyFrom: day('2027-04-01') })).toEqual([
      term,
      { from: day('2027-04-01'), until: null },
    ]);
    // Over before rent went on, or before the end date.
    const closed = { ...on, status: 'ENDED' };
    expect(
      rentPeriods({
        ...closed,
        monthlyFrom: day('2027-04-01'),
        moveOutDate: day('2027-03-10'),
      }),
    ).toEqual([term]);
    expect(rentPeriods({ ...closed, moveOutDate: day('2026-06-15') })).toEqual([
      { from: day('2025-12-01'), until: day('2026-06-15') },
    ]);
  });

  it('shows the dates it ran, once it is over', () => {
    const now = noon('2027-03-10');
    expect(spanOf(on, now)).toEqual({
      start: day('2025-12-01'),
      end: day('2026-11-30'),
      monthly: day('2026-12-01'),
    });
    expect(spanOf(on, now, day('2027-02-01'))).toEqual({
      start: day('2025-12-01'),
      end: day('2027-01-31'),
      monthly: null,
    });
    expect(spanOf({ ...on, status: 'ENDED', moveOutDate: day('2027-01-15') }, now)).toEqual({
      start: day('2025-12-01'),
      end: day('2027-01-15'),
      monthly: null,
    });
    // Before it is active, a term is still ahead of it.
    expect(spanOf({ ...on, status: 'DRAFT' }, now).monthly).toBeNull();
    expect(spanOf({ ...monthly, status: 'DRAFT' }, now).monthly).toEqual(day('2026-03-15'));
  });
});

describe('when the next lease on a home starts', () => {
  const on = goingOn('on', '2025-12-01', '2026-11-30');
  const start = (...leases: ReturnType<typeof lease>[]) =>
    nextStart({ endDate: on.endDate, unit: { leases: [on, ...leases] } });

  it('counts whatever has become of that lease since', () => {
    expect(start()).toBeNull();
    expect(start(lease('b', '2027-02-01', '2028-01-31'))).toEqual(day('2027-02-01'));
    expect(start(lease('b', '2027-02-01', '2028-01-31', 'home', 'ENDED'))).toEqual(
      day('2027-02-01'),
    );
    expect(
      start(
        lease('c', '2028-02-01', '2029-01-31'),
        lease('b', '2027-02-01', '2028-01-31', 'home', 'ENDED'),
      ),
    ).toEqual(day('2027-02-01'));
  });

  it('is not one that is a draft, was called off, or came before', () => {
    const off = {
      ...lease('off', '2027-01-01', '2027-12-31', 'home', 'TERMINATED'),
      moveOutDate: day('2027-01-01'),
    };
    expect(
      start(
        off,
        lease('draft', '2027-01-01', '2027-12-31', 'home', 'DRAFT'),
        lease('before', '2024-12-01', '2025-11-30', 'home', 'ENDED'),
      ),
    ).toBeNull();
  });

  it('is not one from within the term, which was entered by mistake', () => {
    const mistake = {
      ...lease('mistake', '2026-06-01', '2027-05-31', 'home', 'TERMINATED'),
      moveOutDate: day('2026-06-20'),
    };
    expect(start(mistake)).toBeNull();
    expect(start(mistake, lease('b', '2027-02-01', '2028-01-31'))).toEqual(day('2027-02-01'));
  });

  it('is found for each of many leases', () => {
    const starts = nextStarts([
      on,
      lease('b', '2027-02-01', '2028-01-31'),
      lease('elsewhere', '2027-01-01', '2027-12-31', 'other-home'),
    ]);
    expect([...starts]).toEqual([['on', day('2027-02-01')]]);
  });
});

describe('the first day for the lease that comes next', () => {
  const after = (l: ReturnType<typeof lease>, now: string, rentDueDay?: number) =>
    startAfter({ ...l, rentDueDay, rentSteps: null }, noon(now));
  const fixed = lease('fixed', '2025-12-01', '2026-11-30');
  const on = goingOn('on', '2025-12-01', '2026-11-30');

  it('is the day after the end date, while that is still to come or nothing goes on', () => {
    expect(after(on, '2026-10-15')).toEqual(day('2026-12-01'));
    expect(after(on, '2026-12-01')).toEqual(day('2026-12-01'));
    expect(after(fixed, '2027-03-10')).toEqual(day('2026-12-01'));
  });

  it('is the day of the next rent, where the lease has gone on', () => {
    expect(after(on, '2026-12-02')).toEqual(day('2027-01-01'));
    expect(after(on, '2027-03-01')).toEqual(day('2027-03-01'));
    expect(after(on, '2027-03-10')).toEqual(day('2027-04-01'));
    expect(after(on, '2027-03-10', 15)).toEqual(day('2027-03-15'));
    expect(after(month('2026-03-15', '2026-03-31'), '2026-12-22')).toEqual(day('2027-01-01'));
  });

  it('waits for them to move out, when it is for somebody else', () => {
    const free = (moveOutDate: Date | null, l: ReturnType<typeof lease> = on) =>
      freeAfter({ ...l, moveOutDate, rentSteps: null }, noon('2026-12-22'));
    expect(free(null)).toEqual(day('2027-01-01'));
    expect(free(day('2027-02-14'))).toEqual(day('2027-02-15'));
    // Out on the end date, or on a lease that stops there anyway.
    expect(free(day('2026-11-30'))).toEqual(day('2027-01-01'));
    expect(free(day('2027-02-14'), fixed)).toEqual(day('2026-12-01'));
  });
});

describe('the day they left', () => {
  const fixed = lease('fixed', '2025-12-01', '2026-11-30');
  const on = goingOn('on', '2025-12-01', '2026-11-30');
  const now = noon('2026-12-22');
  const left = (l: typeof fixed, moveOutDate: Date | null = null) =>
    leavingDates({ ...l, moveOutDate }, now)?.value;

  it('is today, the planned day once it has come, or the end date of a lease that stopped', () => {
    expect(leavingDates(on, now)).toEqual({
      value: '2026-12-22',
      min: '2025-12-01',
      max: '2026-12-22',
    });
    expect(left(fixed)).toBe('2026-11-30');
    expect(left(on, day('2026-12-15'))).toBe('2026-12-15');
    expect(left(fixed, day('2026-12-05'))).toBe('2026-12-05');
    // Still to come, or from before this lease began.
    expect(left(on, day('2027-01-15'))).toBe('2026-12-22');
    expect(left(on, day('2025-11-15'))).toBe('2026-12-22');
    // Nobody can have left before the first day.
    expect(leavingDates(lease('next', '2027-01-01', '2027-12-31'), now)).toBeNull();
  });

  it('is not still to come, and not before the lease', () => {
    expect(leavingProblem(on, day('2026-12-22'), now)).toBeNull();
    expect(leavingProblem(on, day('2025-12-01'), now)).toBeNull();
    expect(leavingProblem(on, day('2026-12-23'), now)).toBe('Choose today or an earlier day.');
    expect(leavingProblem(on, day('2025-11-30'), now)).toBe('This is before the lease started.');
  });
});

describe('who lives there', () => {
  const at = (tenantId: string, joinedOn: string | null = null) => ({
    tenantId,
    joinedOn: joinedOn ? day(joinedOn) : null,
  });
  const people = (
    start: string,
    tenants: ReturnType<typeof at>[],
    formerTenants = [at('gone')],
  ) => ({
    ...{ startDate: day(start), tenants, formerTenants },
  });

  it('since a day after the lease began, for whoever came later', () => {
    const { startDate } = lease('a', '2026-01-01', '2026-12-31');
    expect(joinedLater(at('kit', '2026-03-10'), { startDate })).toEqual(day('2026-03-10'));
    for (const same of [null, '2026-01-01', '2025-12-15'])
      expect(joinedLater(at('kit', same), { startDate })).toBeNull();
  });

  it('goes on in the next lease as long as one of them does', () => {
    const before = people('2026-01-01', [at('alex'), at('kit', '2026-03-10')]);
    const goesOn = (...tenants: ReturnType<typeof at>[]) =>
      goOnTogether(before, people('2027-01-01', tenants, []));
    expect(goesOn(at('alex'), at('sam'))).toBe(true);
    expect(goesOn(at('kit'))).toBe(true);
    expect(goesOn(at('sam'))).toBe(false);
    // Who had left before its end is not among those who go on.
    expect(goesOn(at('gone'))).toBe(false);
    // Somebody who came back months later didn't stay.
    expect(goesOn(at('alex', '2027-05-01'), at('sam'))).toBe(false);
    // They did, and have moved out of the next one since.
    expect(goOnTogether(before, people('2027-01-01', [at('sam')], [at('alex')]))).toBe(true);
  });

  it('ends for whoever is not on the next lease, on the day that one begins', () => {
    const [first, next] = [
      { status: 'ACTIVE', startDate: day('2026-01-01') },
      { status: 'ACTIVE', startDate: day('2027-01-01') },
    ];
    const unit = { leases: [first, next] };
    expect(isTakenOver({ ...first, unit }, noon('2026-12-31'))).toBe(false);
    expect(isTakenOver({ ...first, unit }, day('2027-01-01'))).toBe(true);
    expect(isTakenOver({ ...next, unit }, noon('2027-06-01'))).toBe(false);
    // One that was closed again has taken nothing over.
    const closed = { leases: [first, { ...next, status: 'TERMINATED' }] };
    expect(isTakenOver({ ...first, unit: closed }, noon('2027-06-01'))).toBe(false);

    const both = [
      { ...first, unitId: '4B', unit },
      { ...next, unitId: '4B', unit },
    ];
    const other = { ...first, unitId: '2A', unit: { leases: [first] } };
    const homes = (leases: typeof both, now: Date) => [...homesOf(leases, now)];
    expect(homes([both[0]], noon('2026-12-31'))).toEqual(['4B']);
    expect(homes([both[0]], noon('2027-01-01'))).toEqual([]);
    expect(homes([both[0], other], noon('2027-01-01'))).toEqual(['2A']);
    expect(homes(both, noon('2027-01-01'))).toEqual(['4B']);
    // It is still to begin, or has never been signed, or is over.
    expect(homes([both[1]], noon('2026-06-01'))).toEqual(['4B']);
    for (const status of ['DRAFT', 'ENDED', 'TERMINATED'])
      expect(homes([{ ...other, status }], noon('2026-06-01'))).toEqual([]);

    const kit = { leases: [{ lease: both[0] }] };
    expect(rents(kit, '4B', noon('2026-12-31'))).toBe(true);
    expect(rents(kit, '4B', noon('2027-01-01'))).toBe(false);
    expect(rents(kit, '2A', noon('2026-12-31'))).toBe(false);
  });
});
