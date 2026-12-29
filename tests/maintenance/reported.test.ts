import { describe, expect, it } from 'vitest';
import {
  correctable,
  enteredByManager,
  momentOn,
  reportedAt,
  residentsOf,
} from '@/lib/maintenance/reported';
import { helper, manager } from '../support/team';

/** Repairs a manager hears about by phone or in person. */
const now = new Date('2026-12-22T18:30:00.000Z');
const at = (day: string) => {
  const result = reportedAt(day, now);
  return typeof result === 'string' ? result : result.toISOString();
};

describe('the day a repair was reported', () => {
  it('is kept at noon, so that it is the same day everywhere, and today is now', () => {
    expect(at('2026-12-19')).toBe('2026-12-19T12:00:00.000Z');
    expect(at('2026-12-22')).toBe('2026-12-22T18:30:00.000Z');
  });
  it('can already be tomorrow further east, but not later', () => {
    expect(at('2026-12-23')).toBe('2026-12-22T18:30:00.000Z');
    expect(at('2026-12-24')).toBe('The date it was reported is in the future.');
  });
  it('is now for whoever types today, also where it is another day than in UTC', () => {
    const evening = new Date('2026-12-30T02:00:00.000Z');
    const typed = (day: string, zone?: string) => momentOn(day, evening, zone);
    expect(typed('2026-12-29', 'America/Chicago')).toBe(evening);
    expect(typed('2026-12-28', 'America/Chicago')).toEqual(new Date('2026-12-28T12:00:00.000Z'));
    expect(typed('2026-12-31', 'America/Chicago')).toBe('ahead');
    // Nobody said where that is.
    expect(typed('2026-12-29')).toEqual(new Date('2026-12-29T12:00:00.000Z'));
    const noon = new Date('2026-12-29T12:00:00.000Z');
    expect(momentOn('2026-12-30', noon, 'Pacific/Kiritimati')).toBe(noon);
    expect(reportedAt('2026-12-31', noon, 'Pacific/Kiritimati')).toBe(noon);
    expect(reportedAt('2027-01-01', noon, 'Pacific/Kiritimati')).toBe(
      'The date it was reported is in the future.',
    );
  });
  it('has to be a real day', () => {
    for (const day of ['', '2026-02-30', '12/19/2026', '0026-12-19'])
      expect(at(day)).toBe('Enter the date it was reported.');
  });
  it('is read like any other day of a repair', () => {
    expect(momentOn('2026-12-19', now)).toEqual(new Date('2026-12-19T12:00:00.000Z'));
    expect(momentOn('2026-12-23', now)).toBe(now);
    expect(momentOn('2026-12-24', now)).toBe('ahead');
    expect(momentOn('1999-12-31', now)).toBeNull();
  });
});

it('names everybody in a unit once, also with a renewal that has been signed', () => {
  const alex = { tenant: { id: 'alex', name: 'Alex' } };
  const sam = { tenant: { id: 'sam', name: 'Sam' } };
  const from = (day: string, ...tenants: (typeof alex)[]) => ({
    ...{ status: 'ACTIVE', startDate: new Date(`${day}T00:00:00.000Z`) },
    tenants,
  });
  const before = from('2026-01-01', alex, sam);
  expect(residentsOf([before, from('2027-01-01', alex)], now)).toEqual([alex.tenant, sam.tenant]);
  // The renewal has begun without Sam, who has nothing to do with the home any more.
  expect(residentsOf([before, from('2026-12-01', alex)], now)).toEqual([alex.tenant]);
  expect(residentsOf([])).toEqual([]);
});

it('knows what a manager entered from what a tenant sent', () => {
  const opened = (role?: string) => ({ kind: 'CREATED', actor: role ? { role } : null });
  const by = (tenantId: string | null, ...events: ReturnType<typeof opened>[]) =>
    enteredByManager({ tenantId, events });
  expect(by(null)).toBe(true);
  expect(by('alex', opened('MANAGER'))).toBe(true);
  expect(by('alex', opened('OWNER'))).toBe(true);
  expect(by('alex', opened('TENANT'))).toBe(false);
  // Older requests may have lost their account, and a manager's comment changes nothing.
  expect(by('alex', opened())).toBe(false);
  expect(by('alex', { kind: 'COMMENT', actor: { role: 'MANAGER' } })).toBe(false);
});

it('lets a comment be put right by whoever wrote it, and by whoever runs the company', () => {
  const [jordan, robin] = [
    { ...manager('org'), subjectId: 'jordan' },
    { ...helper('org', 'REPAIRS'), subjectId: 'robin' },
  ];
  const by = (id: string, role: string, kind = 'COMMENT') => ({ kind, actor: { id, role } });
  expect(correctable(robin, by('robin', 'HELPER'))).toBe(true);
  expect(correctable(robin, by('jordan', 'MANAGER'))).toBe(false);
  for (const one of [by('jordan', 'MANAGER'), by('robin', 'HELPER'), by('olive', 'OWNER')])
    expect(correctable(jordan, one)).toBe(true);
  // What a tenant wrote, what nobody is known to have written, and what was no comment.
  for (const one of [
    by('alex', 'TENANT'),
    by('jordan', 'MANAGER', 'CREATED'),
    { kind: 'COMMENT', actor: null },
  ])
    expect(correctable(jordan, one)).toBe(false);
});
