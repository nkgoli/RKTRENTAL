import { describe, expect, it } from 'vitest';
import type { EditorValues, MaintenanceEditorData } from '@/lib/maintenance/editor';
import { FREE } from '@/lib/storage/acts';
import {
  activityEntries,
  edited,
  fieldsSent,
  photoLine,
  requestMeta,
  statusStep,
} from '@/components/maintenance/editor-view';

const record = {
  title: 'Kitchen sink leak',
  property: { id: 'p', name: 'Maple Court' },
  unit: { id: 'u', number: '4B', isImplicit: false },
};
const event = (
  values: Partial<MaintenanceEditorData['events'][number]>,
): MaintenanceEditorData['events'][number] => ({
  id: 'e',
  kind: 'CREATED',
  body: null,
  fromStatus: null,
  toStatus: null,
  createdAt: '2026-10-20T18:57:00.000Z',
  editedAt: null,
  actor: null,
  correctable: false,
  ...values,
});
const photo = (name: string, createdAt: string, caption: string | null = null) => ({
  createdAt,
  file: {
    ...{ id: name, name, caption, kind: 'PHOTO' as const, mimeType: 'image/png' },
    ...{ place: 'unit:u', acts: FREE },
  },
});

describe('maintenance editor view helpers', () => {
  it('maps saved status onto the board steps', () => {
    expect(statusStep('NEW')).toBe(0);
    expect(statusStep('IN_PROGRESS')).toBe(2);
    expect(statusStep('DONE')).toBe(3);
    expect(statusStep('CANCELLED')).toBe(-1);
  });

  it('builds the header meta line from the saved request', () => {
    expect(requestMeta(record)).toBe('Kitchen sink leak · Maple Court · Unit 4B');
    expect(requestMeta({ ...record, unit: null })).toBe(
      'Kitchen sink leak · Maple Court · Whole building',
    );
  });

  it('describes attached photos', () => {
    expect(photoLine([])).toBe('Photos · none added');
    expect(photoLine([photo('sink.png', '2026-10-20T19:00:00.000Z')])).toBe('sink.png · 1 photo');
    expect(
      photoLine([
        photo('sink.png', '2026-10-20T19:00:00.000Z'),
        photo('pipe.png', '2026-10-20T19:01:00.000Z'),
      ]),
    ).toBe('sink.png and 1 more · 2 photos');
    expect(photoLine([photo('IMG_1.png', '2026-10-20T19:00:00.000Z', 'Under the sink')])).toBe(
      'Under the sink · 1 photo',
    );
  });

  it('lists real events newest first with photos summarised as one entry', () => {
    const entries = activityEntries({
      events: [
        event({
          id: 'c',
          kind: 'COMMENT',
          body: 'Visit at 2 PM',
          actor: { name: 'Pat Manager', role: 'MANAGER' },
          createdAt: '2026-10-21T09:00:00.000Z',
          editedAt: '2026-10-21T10:00:00.000Z',
          correctable: true,
        }),
        event({
          id: 's',
          kind: 'STATUS_CHANGED',
          fromStatus: 'NEW',
          toStatus: 'ASSIGNED',
          createdAt: '2026-10-20T20:00:00.000Z',
        }),
        event({ id: 'o', kind: 'CREATED' }),
      ],
      photos: [photo('sink.png', '2026-10-20T19:00:00.000Z')],
    });
    expect(entries.map((entry) => entry.title)).toEqual([
      'Pat Manager',
      'New → Assigned',
      '1 photo attached',
      'Reported',
    ]);
    expect(entries[0]).toMatchObject({
      ...{ comment: true, body: 'Visit at 2 PM', edited: true, correctable: true },
    });
    expect(entries[2]).toMatchObject({ author: 'sink.png', edited: false, correctable: false });
  });
});

describe('what follows from a change in the editor', () => {
  const today = '2026-12-28';
  const values: EditorValues = {
    ...{ title: 'Leak', description: '', place: 'unit:u', priority: 'NORMAL', status: 'NEW' },
    ...{ vendor: '', bookedFor: '', finishedOn: '', tenantId: '', reportedOn: '2026-12-20' },
  };
  /** One change after the other, on a repair that was saved like this. */
  const after = (saved: Partial<EditorValues>, ...changes: Partial<EditorValues>[]) => {
    const start = { ...values, ...saved };
    const { status, vendor, bookedFor, finishedOn } = changes.reduce<EditorValues>(
      (now, change) => edited(now, change, start, today),
      start,
    );
    return [status, vendor, bookedFor, finishedOn];
  };

  it('is that a new one somebody comes for has been assigned, and the other way round', () => {
    expect(after({}, { vendor: 'Al' })).toEqual(['ASSIGNED', 'Al', '', '']);
    expect(after({}, { bookedFor: '2027-01-05' })).toEqual(['ASSIGNED', '', '2027-01-05', '']);
    expect(after({}, { vendor: 'Al' }, { vendor: ' ' })).toEqual(['NEW', ' ', '', '']);
    const booked = { status: 'ASSIGNED', vendor: 'Al', bookedFor: '2027-01-05' } as const;
    expect(after(booked, { vendor: '' })).toEqual(['ASSIGNED', '', '2027-01-05', '']);
    expect(after(booked, { vendor: '' }, { bookedFor: '' })).toEqual(['NEW', '', '', '']);
    // Work that has begun goes on, whoever does it.
    expect(after({ status: 'IN_PROGRESS', vendor: 'Al' }, { vendor: '' })).toEqual([
      ...['IN_PROGRESS', '', '', ''],
    ]);
    // Another word changes nothing of that.
    expect(after({ vendor: 'Al' }, { title: 'Drip' })).toEqual(['NEW', 'Al', '', '']);
  });

  it('is that nobody comes for one that is new again', () => {
    const booked = { status: 'ASSIGNED', vendor: 'Al', bookedFor: '2027-01-05' } as const;
    expect(after(booked, { status: 'NEW' })).toEqual(['NEW', 'Al', '', '']);
    expect(after(booked, { status: 'NEW' }, { status: 'IN_PROGRESS' })).toEqual([
      ...['IN_PROGRESS', 'Al', '2027-01-05', ''],
    ]);
  });

  it('is that one that is done was finished today, unless it says when', () => {
    expect(after({}, { status: 'DONE' })).toEqual(['DONE', '', '', today]);
    const done = { status: 'DONE', finishedOn: '2026-12-22' } as const;
    expect(after(done, { status: 'IN_PROGRESS' })).toEqual(['IN_PROGRESS', '', '', '']);
    expect(after(done, { status: 'CANCELLED' }, { status: 'DONE' })).toEqual([
      ...['DONE', '', '', '2026-12-22'],
    ]);
    expect(after({}, { status: 'DONE' }, { finishedOn: '2026-12-24' }, { status: 'DONE' })).toEqual(
      ['DONE', '', '', '2026-12-24'],
    );
  });

  it('is saved with only what its status asks for', () => {
    const days = (...asked: Parameters<typeof fieldsSent>) =>
      fieldsSent(...asked).filter((name) =>
        ['bookedFor', 'finishedOn', 'tenantId', 'reportedOn'].includes(name),
      );
    for (const status of ['NEW', 'ASSIGNED', 'IN_PROGRESS'] as const)
      expect(days(status, false)).toEqual(['bookedFor']);
    expect(days('DONE', false)).toEqual(['finishedOn']);
    expect(days('CANCELLED', false)).toEqual([]);
    expect(days('CANCELLED', true)).toEqual(['tenantId', 'reportedOn']);
    expect(fieldsSent('NEW', false)).toEqual([
      ...['title', 'description', 'place', 'priority', 'status', 'vendor', 'bookedFor'],
    ]);
  });
});
