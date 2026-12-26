import { describe, expect, it } from 'vitest';
import {
  amountOf,
  atFrom,
  ConditionError,
  conditionPath,
  noteText,
  progressText,
  roomName,
  roomsOf,
  type Progress,
} from '@/lib/condition/core';

describe('the rooms a report begins with', () => {
  const home = { bedrooms: 2, bathrooms: '1.0', isImplicit: false };

  it('follows the home', () => {
    expect(roomsOf(home)).toEqual([
      'Entry',
      'Living room',
      'Kitchen',
      'Bedroom 1',
      'Bedroom 2',
      'Bathroom',
      'Keys and meters',
    ]);
    // Half a bathroom is one more to look at, and a house has an outside.
    expect(roomsOf({ bedrooms: 1, bathrooms: '1.5', isImplicit: true })).toEqual([
      'Entry',
      'Living room',
      'Kitchen',
      'Bedroom',
      'Bathroom 1',
      'Bathroom 2',
      'Outside',
      'Keys and meters',
    ]);
  });

  it('knows a studio, and homes nobody has described', () => {
    expect(roomsOf({ ...home, bedrooms: 0 }).join()).not.toContain('Bedroom');
    expect(roomsOf({ bedrooms: null, bathrooms: null, isImplicit: false })).toEqual([
      'Entry',
      'Living room',
      'Kitchen',
      'Bedroom',
      'Bathroom',
      'Keys and meters',
    ]);
    expect(roomsOf({ ...home, bathrooms: 0 })).toContain('Bathroom');
    // A typing mistake doesn't make a hundred rooms.
    expect(roomsOf({ bedrooms: 900, bathrooms: 900, isImplicit: false })).toHaveLength(24);
  });
});

describe('what people type', () => {
  it('keeps names on one line, and the lines of a note', () => {
    expect(roomName('  Laundry \n room ')).toBe('Laundry room');
    expect(noteText('  Forks   4\nKnives\t4 ')).toBe('Forks 4\nKnives 4');
  });

  it('says what is missing or too long', () => {
    for (const nothing of ['', ' \n ', undefined, 7, null]) {
      expect(() => roomName(nothing)).toThrow(new ConditionError('Enter a name.'));
      expect(() => noteText(nothing)).toThrow(new ConditionError('Write something first.'));
    }
    expect(roomName('x'.repeat(40))).toHaveLength(40);
    expect(() => roomName('x'.repeat(41))).toThrow('Use up to 40 characters for the name.');
    expect(noteText('x'.repeat(1000))).toHaveLength(1000);
    expect(() => noteText('x'.repeat(1001))).toThrow('Use up to 1,000 characters.');
  });
});

describe('the address of a report', () => {
  it('is one for each side', () => {
    const line = { at: 'MOVE_OUT', leaseId: 'lease-1' } as const;
    expect(conditionPath('LANDLORD', line)).toBe('/leases/lease-1/condition?at=move-out');
    expect(conditionPath('TENANT', { ...line, at: 'MOVE_IN' })).toBe(
      '/condition?lease=lease-1&at=move-in',
    );
  });

  it('is read back, whatever stands in it', () => {
    expect(atFrom('move-in')).toBe('MOVE_IN');
    expect(atFrom('move-out')).toBe('MOVE_OUT');
    for (const other of ['MOVE_IN', 'constructor', '', undefined, ['move-in']])
      expect(atFrom(other)).toBeNull();
  });
});

describe('how far a report is', () => {
  const progress = (over: Partial<Progress> = {}): Progress => ({
    at: 'MOVE_IN',
    photos: 12,
    notes: 1,
    confirmed: { LANDLORD: null, TENANT: null },
    closed: false,
    ...over,
  });
  const day = '2026-12-26';
  const says = (over: Partial<Progress> = {}) => [
    progressText(progress(over), 'LANDLORD', 'tenant'),
    progressText(progress(over), 'TENANT', 'your landlord'),
  ];

  it('counts what is in it', () => {
    expect(amountOf({ photos: 12, notes: 1 })).toBe('12 photos, 1 note');
    expect(amountOf({ photos: 1, notes: 0 })).toBe('1 photo');
    expect(amountOf({ photos: 0, notes: 3 })).toBe('3 notes');
    expect(amountOf({ photos: 0, notes: 0 })).toBe('');
  });

  it('tells each side whom it waits for', () => {
    expect(progressText(null, 'TENANT', 'your landlord')).toBe('Not started');
    expect(says({ photos: 0, notes: 0 })).toEqual(['Not started', 'Not started']);
    expect(says()).toEqual(['12 photos, 1 note', '12 photos, 1 note']);
    expect(says({ confirmed: { LANDLORD: day, TENANT: null } })).toEqual([
      'Waiting for tenant',
      'Waiting for you',
    ]);
    expect(says({ confirmed: { LANDLORD: null, TENANT: day } })).toEqual([
      'Waiting for you',
      'Waiting for your landlord',
    ]);
  });

  it('only calls it confirmed when both did', () => {
    expect(says({ confirmed: { LANDLORD: day, TENANT: day }, closed: true })).toEqual([
      'Confirmed',
      'Confirmed',
    ]);
    // Their deposit was settled first: nobody is asked any more.
    expect(says({ confirmed: { LANDLORD: day, TENANT: null }, closed: true })).toEqual([
      '12 photos, 1 note',
      '12 photos, 1 note',
    ]);
  });
});
