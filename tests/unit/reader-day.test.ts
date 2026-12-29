import { describe, expect, it } from 'vitest';
import { dateIn, dayIn, todayIn, zoneFrom } from '@/lib/reader-day';

const CHICAGO = 'America/Chicago';
/** Fourteen hours ahead, and eleven behind: no two days are further apart. */
const [KIRITIMATI, PAGO_PAGO] = ['Pacific/Kiritimati', 'Pacific/Pago_Pago'];
const evening = new Date('2026-12-30T02:00:00.123Z');

describe('the time zone of whoever reads', () => {
  it('is one there is', () => {
    for (const zone of [CHICAGO, KIRITIMATI, 'America/Argentina/Buenos_Aires', 'Etc/GMT+5', 'UTC'])
      expect(zoneFrom(zone)).toBe(zone);
  });

  it('is not known otherwise', () => {
    for (const named of [
      ...[undefined, '', ' ', 'Mars/Base', 'Chicago', `America/${'x'.repeat(80)}`],
      ...['../../etc/passwd', 'America/Chicago; Path=/', 'America/Chicago\n', '<b>UTC</b>'],
    ])
      expect(zoneFrom(named), String(named)).toBeUndefined();
  });
});

describe('the day it is', () => {
  it('goes by where somebody reads', () => {
    expect(todayIn(CHICAGO, evening)).toBe('2026-12-29');
    expect(todayIn(PAGO_PAGO, evening)).toBe('2026-12-29');
    expect(todayIn(KIRITIMATI, evening)).toBe('2026-12-30');
    expect(todayIn(KIRITIMATI, new Date('2026-12-29T10:00:00Z'))).toBe('2026-12-30');
    expect(todayIn(KIRITIMATI, new Date('2026-12-29T09:59:59Z'))).toBe('2026-12-29');
  });

  it('is the one in UTC where nobody knows better', () => {
    for (const zone of [undefined, '', 'Mars/Base'])
      expect(todayIn(zone, evening)).toBe('2026-12-30');
  });

  it('changes with the year, and with the clocks in spring and autumn', () => {
    expect(todayIn(CHICAGO, new Date('2027-01-01T05:59:59Z'))).toBe('2026-12-31');
    expect(todayIn(CHICAGO, new Date('2027-01-01T06:00:00Z'))).toBe('2027-01-01');
    // In summer midnight is an hour earlier in UTC.
    expect(todayIn(CHICAGO, new Date('2026-07-01T04:59:59Z'))).toBe('2026-06-30');
    expect(todayIn(CHICAGO, new Date('2026-07-01T05:00:00Z'))).toBe('2026-07-01');
  });
});

describe('the day something happened', () => {
  it('goes by where somebody reads', () => {
    expect(dayIn(CHICAGO, evening)).toBe('2026-12-29');
    expect(dayIn(KIRITIMATI, new Date('2026-12-29T11:30:00Z'))).toBe('2026-12-30');
    expect(dayIn(undefined, evening)).toBe('2026-12-30');
  });

  it('stays the one that somebody typed', () => {
    for (const zone of [CHICAGO, KIRITIMATI, PAGO_PAGO, undefined])
      for (const kept of ['2026-12-30T00:00:00.000Z', '2026-12-30T12:00:00.000Z'])
        expect(dayIn(zone, new Date(kept)), `${zone} ${kept}`).toBe('2026-12-30');
    // A moment close to it is none.
    expect(dayIn(CHICAGO, new Date('2026-12-30T00:00:00.001Z'))).toBe('2026-12-29');
    expect(dayIn(KIRITIMATI, new Date('2026-12-30T12:00:00.001Z'))).toBe('2026-12-31');
  });

  it('is a date like those of a lease', () => {
    expect(dateIn(CHICAGO, evening)).toEqual(new Date('2026-12-29T00:00:00.000Z'));
    expect(dateIn(CHICAGO, dateIn(CHICAGO, evening))).toEqual(dateIn(CHICAGO, evening));
  });
});
