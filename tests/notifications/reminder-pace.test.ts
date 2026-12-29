import type { ReminderAttemptStatus } from '@prisma/client';
import { describe, expect, it } from 'vitest';
import { heldBackBy, type SentReminder } from '@/lib/notifications/reminder-pace';

const now = new Date('2026-12-29T15:00:00Z');
const HOUR = 60 * 60_000;
const alex = 'alex@example.test';
const sam = 'sam@example.test';
const went = (hoursAgo: number, ...to: [string, ReminderAttemptStatus][]): SentReminder => ({
  dispatchedAt: new Date(now.getTime() - hoursAgo * HOUR),
  attempts: to.map(([recipient, status]) => ({ recipient, status })),
});
const held = (sent: SentReminder[], to = [alex], again = false) =>
  heldBackBy(sent, to, { now, again });

describe('whether another reminder goes out', () => {
  it('asks when one of its readers got one in the last 12 hours, or may have', () => {
    expect(held([])).toBeNull();
    for (const status of ['MOCK_RECORDED', 'ACCEPTED', 'DELIVERED'] as const)
      expect(held([went(1, [alex, status])])).toBe('REMINDER_ALREADY_DISPATCHED');
    expect(held([went(1, [alex, 'UNCERTAIN'])])).toBe('REMINDER_UNCONFIRMED');
    expect(held([went(11.99, [alex, 'ACCEPTED'])])).toBe('REMINDER_ALREADY_DISPATCHED');
    expect(held([went(12, [alex, 'ACCEPTED'], [sam, 'UNCERTAIN'])], [alex, sam])).toBeNull();
    // One that arrived is what counts, whatever became of the next.
    expect(held([went(1, [alex, 'UNCERTAIN']), went(2, [alex, 'DELIVERED'])])).toBe(
      'REMINDER_ALREADY_DISPATCHED',
    );
  });

  it('doesn’t ask about somebody else, or one that never left', () => {
    expect(held([went(1, [sam, 'ACCEPTED'], [alex, 'FAILED'])])).toBeNull();
    expect(held([went(1, [alex, 'CANCELLED'])])).toBeNull();
    expect(held([went(1, [sam, 'ACCEPTED'])], [alex, sam])).toBe('REMINDER_ALREADY_DISPATCHED');
  });

  it('goes on once somebody says so', () => {
    expect(held([went(1, [alex, 'ACCEPTED'])], [alex], true)).toBeNull();
    expect(held([went(1, [alex, 'UNCERTAIN'])], [alex], true)).toBeNull();
  });

  it('waits for one that is still on its way, whoever it is for', () => {
    for (const status of ['READY', 'SENDING'] as const)
      for (const again of [false, true])
        expect(held([went(0, [sam, status])], [alex], again)).toBe('UNRESOLVED_DISPATCH');
    expect(held([went(0, [sam, 'ACCEPTED'], [alex, 'READY'])])).toBe('UNRESOLVED_DISPATCH');
  });

  it('ends at ten a day', () => {
    const many = (count: number, status: ReminderAttemptStatus) =>
      Array.from({ length: count }, () => went(20, [sam, status]));
    expect(held(many(9, 'ACCEPTED'), [alex], true)).toBeNull();
    for (const status of ['FAILED', 'CANCELLED'] as const)
      expect(held([...many(9, 'ACCEPTED'), ...many(5, status)], [alex], true)).toBeNull();
    expect(held([...many(9, 'ACCEPTED'), ...many(1, 'UNCERTAIN')], [alex], true)).toBe(
      'REMINDER_LIMIT',
    );
    expect(held(many(10, 'MOCK_RECORDED'), [alex])).toBe('REMINDER_LIMIT');
  });
});
