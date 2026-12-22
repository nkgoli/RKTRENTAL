import { describe, expect, it } from 'vitest';
import {
  currentLease,
  currentPerHome,
  hasEnded,
  isFormerLease,
  isPastLease,
  lastDay,
  neverStarted,
  nextLeases,
  stayOf,
} from '../../src/lib/leases/current';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const noon = (iso: string) => new Date(`${iso}T12:00:00.000Z`);
const lease = (id: string, start: string, end: string, unitId = 'home', status = 'ACTIVE') => ({
  id,
  unitId,
  status,
  startDate: day(start),
  endDate: day(end),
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

  it('is one stay with the leases that renewed it, but not with one that was called off', () => {
    const ended = { ...first, status: 'ENDED' };
    const off = { ...renewal, status: 'TERMINATED', moveOutDate: renewal.startDate };
    const draft = { ...renewal, status: 'DRAFT' };
    expect(stayOf([off, ended])).toEqual({ from: day('2025-12-01'), until: day('2026-11-30') });
    expect(
      stayOf([{ ...renewal, status: 'ENDED', moveOutDate: day('2027-03-15') }, ended]),
    ).toEqual({ from: day('2025-12-01'), until: day('2027-03-15') });
    expect(stayOf([off, draft])).toBeNull();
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
