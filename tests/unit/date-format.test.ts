import { describe, expect, it } from 'vitest';
import { dateFormat } from '@/lib/date-format';

describe('dateFormat', () => {
  const day = dateFormat({ month: 'short', day: 'numeric', year: 'numeric' });

  it('writes the day it is in UTC', () => {
    expect(day(new Date('2026-10-01T00:00:00Z'))).toBe('Oct 1, 2026');
    expect(day(new Date('2026-10-01T23:59:59Z'))).toBe('Oct 1, 2026');
    expect(dateFormat({ dateStyle: 'long' })(new Date('2026-03-31T00:00:00Z'))).toBe(
      'March 31, 2026',
    );
  });

  it('does not fail on something that is no date', () => {
    expect(day(new Date('soon'))).toBe('Invalid Date');
  });
});
