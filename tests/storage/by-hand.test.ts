import { describe, expect, it } from 'vitest';
import { actsOn, goesOut, type Placed } from '@/lib/storage/acts';
import { planChange, type FileChange } from '@/lib/storage/change';
import { parseJsonChange, publicDocument } from '@/lib/storage/http';
import { kindLabel, kindsFor } from '@/lib/storage/kinds';
import { FileService } from '@/lib/storage/service';
import type { StoredDocument } from '@/lib/storage/types';
import { typedFileName } from '@/lib/storage/validation';
import { memoryRepo, PDF } from './helpers';

describe('a name typed by hand', () => {
  const pdf = { name: 'Lease.pdf', mimeType: 'application/pdf' };
  const jpg = { name: 'IMG_2041.jpeg', mimeType: 'image/jpeg' };

  it.each([
    ['Lease 2026', 'Lease 2026.pdf'],
    ['Lease 2026.PDF', 'Lease 2026.PDF'],
    ['v1.2 final', 'v1.2 final.pdf'],
    ['Lease.', 'Lease.pdf'],
    ['  House   rules .pdf', 'House rules.pdf'],
    ['Kündigung Müller', 'Kündigung Müller.pdf'],
    ['契約書', '契約書.pdf'],
    ['2026/27\\signed', '2026-27-signed.pdf'],
    ['two\nlines', 'two lines.pdf'],
    // It would read "exe.fdp" from the right.
    ['Lease\u202efdp.exe', 'Lease fdp.exe.pdf'],
  ])('makes %j into %j', (typed, name) => expect(typedFileName(typed, pdf)).toBe(name));

  it('ends as the file did, or as files of its kind do', () => {
    expect(typedFileName('Door', jpg)).toBe('Door.jpeg');
    expect(typedFileName('Door.jpg', jpg)).toBe('Door.jpg');
    // That is no picture of that kind.
    expect(typedFileName('Door.png', jpg)).toBe('Door.png.jpeg');
    expect(typedFileName('Door', { ...jpg, name: 'scan' })).toBe('Door.jpg');
    expect(typedFileName('Door', { name: 'Door', mimeType: 'text/plain' })).toBe('Door');
  });

  it.each(['', '   ', '.pdf', ' . ', '...'])('asks for one instead of %j', (typed) =>
    expect(() => typedFileName(typed, pdf)).toThrow(
      expect.objectContaining({ message: 'Enter a name.', field: 'name', status: 400 }),
    ),
  );

  it('has room for its ending, and cuts no letter in half', () => {
    const long = typedFileName('x'.repeat(400), pdf);
    expect([long.length, long.slice(-5)]).toEqual([180, 'x.pdf']);
    expect(typedFileName(`${'x'.repeat(175)}😀😀`, pdf)).toBe(`${'x'.repeat(175)}😀.pdf`);
  });
});

describe('what can be done about a file', () => {
  const addendum: Placed = { kind: 'ADDENDUM' };
  const copy = (signedAt: Date | null, supersededAt: Date | null = null) => ({
    agreement: { signedAt, supersededAt },
  });
  const [then, open] = [new Date('2026-12-01'), copy(null)];
  const [signed, replaced] = [copy(then), copy(then, then)];

  it.each<[string, Partial<Placed>, ReturnType<typeof actsOn>]>([
    ['one that nobody was sent', {}, { sentWith: null, ofRepair: false, leave: null }],
    [
      'one that is out for signature',
      { agreementFiles: [open] },
      { sentWith: 'lease', ofRepair: false, leave: 'out' },
    ],
    [
      'one that was left out',
      { agreementFiles: [open], leftOutAt: then },
      { sentWith: 'lease', ofRepair: false, leave: 'back' },
    ],
    [
      'one with everyone’s signatures',
      { agreementFiles: [open, signed] },
      { sentWith: 'lease', ofRepair: false, leave: null },
    ],
    [
      'one that was signed with terms that have changed',
      { agreementFiles: [replaced, open] },
      { sentWith: 'lease', ofRepair: false, leave: 'out' },
    ],
    [
      'the signed lease itself',
      { kind: 'LEASE', agreementFiles: [replaced] },
      { sentWith: 'lease', ofRepair: false, leave: null },
    ],
    [
      'a deposit statement',
      { kind: 'NOTICE', depositLetterOf: { id: 'statement' } },
      { sentWith: 'statement', ofRepair: false, leave: null },
    ],
    [
      'a photo of a repair',
      { kind: 'PHOTO', maintenancePhoto: { id: 'photo' } },
      { sentWith: null, ofRepair: true, leave: null },
    ],
  ])('knows %s', (_, data, acts) => expect(actsOn({ ...addendum, ...data })).toEqual(acts));

  it('sends addendums with the lease, unless they were left out', () => {
    expect(goesOut({ kind: 'ADDENDUM' })).toBe(true);
    expect(goesOut({ kind: 'ADDENDUM', leftOutAt: then })).toBe(false);
    expect(goesOut({ kind: 'DISCLOSURE' })).toBe(false);
  });

  it('offers a photo only for pictures', () => {
    const [papers, pictures] = [kindsFor('application/pdf'), kindsFor('image/heic')];
    expect(papers.map(([kind]) => kind)).not.toContain('PHOTO');
    expect(pictures.map(([, label]) => label)).toEqual([
      ...['Lease', 'Addendum', 'Disclosure', 'Notice', 'Inspection', 'ID', 'Photo', 'Other'],
    ]);
    expect([kindLabel('INSPECTION'), kindLabel('RECEIPT')]).toEqual(['Inspection', 'Other']);
  });
});

describe('what a change comes to', () => {
  const now = new Date('2026-12-24');
  const picture: StoredDocument = {
    ...{ id: 'door', organizationId: 'org', storageKey: 'key', sizeBytes: 9, createdAt: now },
    ...{ leaseId: null, unitId: 'unit-1', propertyId: null },
    ...{ kind: 'OTHER', name: 'Door.jpg', mimeType: 'image/jpeg' },
  };
  const photo: StoredDocument = { ...picture, kind: 'PHOTO', caption: 'Front door' };
  const plan = (change: FileChange, of = photo) => planChange(of, change, now);

  it('is nothing where nothing is new', () => {
    const same: FileChange = {
      ...{ name: ' Door.jpg ', kind: 'PHOTO', caption: 'Front  door ', leftOut: false },
      target: { kind: 'unit', id: 'unit-1' },
    };
    expect([plan({}), plan(same)]).toEqual([{}, {}]);
    expect(plan({ caption: ' ' }, { ...photo, caption: null })).toEqual({});
  });

  it('is a caption for a photo, and for nothing else', () => {
    expect(plan({ caption: ' By\n the  door ' })).toEqual({ caption: 'By the door' });
    expect(plan({ caption: '' })).toEqual({ caption: null });
    expect(plan({ caption: 'Door', kind: 'PHOTO' }, picture)).toEqual({
      ...{ caption: 'Door', kind: 'PHOTO' },
    });
    expect(plan({ caption: 'Door' }, picture)).toEqual({});
    expect(plan({ caption: 'Door', kind: 'OTHER' })).toEqual({ kind: 'OTHER' });
    const long = 'x'.repeat(200);
    expect(plan({ caption: long })).toEqual({ caption: long });
    expect(() => plan({ caption: `${long}x` })).toThrow(
      expect.objectContaining({ message: 'Use 200 characters or fewer.', field: 'caption' }),
    );
  });
});

describe('a file that was sent', () => {
  const manager = { organizationId: 'org-1', subjectId: 'jordan', role: 'MANAGER' } as const;
  const [then, target] = [new Date('2026-12-01'), { kind: 'lease', id: 'lease-1' } as const];

  it('stays, and nobody is told that it is gone', async () => {
    const [repo, stored] = [memoryRepo(), new Map<string, Uint8Array>()];
    const storage = {
      driver: 'memory',
      put: async (key: string, body: Uint8Array) => void stored.set(key, body),
      get: async () => null,
      delete: async (key: string) => void stored.delete(key),
      getSignedUrl: async () => null,
    };
    const access = { canAccessTarget: async () => true, canAccessDocument: async () => true };
    const files = new FileService(storage, repo, access);
    const { id } = await files.upload(manager, {
      ...{ target, kind: 'ADDENDUM', fileName: 'Pets.pdf', mimeType: 'application/pdf', body: PDF },
    });
    const agreement = { version: 1, signedAt: null, supersededAt: then, archiveStatus: 'NONE' };
    const reference = { agreementId: 'a', slot: `ADDENDUM:${id}`, sha256: 'x', agreement };
    Object.assign(repo.rows[0], { agreementFiles: [reference] });
    await expect(files.delete(manager, id)).rejects.toMatchObject({
      message: 'This file is part of a lease that was sent, so it stays as it is.',
      status: 403,
    });
    expect([repo.rows.length, stored.size]).toEqual([1, 1]);
    expect(publicDocument(repo.rows[0]).leftOut).toBe(false);
    expect(publicDocument({ ...repo.rows[0], leftOutAt: then }).leftOut).toBe(true);
    Object.assign(repo.rows[0], { agreementFiles: [] });
    await files.delete(manager, id);
    expect([repo.rows.length, stored.size]).toEqual([0, 0]);
  });
});

describe('a change sent to the server', () => {
  it('holds what was sent, and nothing else', () => {
    expect(parseJsonChange({ name: 'Lease', organizationId: 'theirs', isCover: true })).toEqual({
      name: 'Lease',
    });
    expect(
      parseJsonChange({ kind: 'ID', leftOut: false, targetType: 'unit', targetId: 'unit-1' }),
    ).toEqual({ kind: 'ID', leftOut: false, target: { kind: 'unit', id: 'unit-1' } });
    for (const nothing of [null, undefined, {}, 'text'])
      expect(parseJsonChange(nothing)).toEqual({});
  });

  it.each([
    [{ name: 5 }, 'name must be a string'],
    [{ leftOut: 'yes' }, 'leftOut must be a boolean'],
    [{ caption: null }, 'caption must be a string'],
    [{ targetType: 'unit' }, expect.stringContaining('targetId')],
    [{ targetType: 'moon', targetId: 'x' }, expect.stringContaining('targetType')],
  ])('is refused as %j', async (body, error) => {
    const answer = parseJsonChange(body) as Response;
    expect([answer.status, await answer.json()]).toEqual([400, { error }]);
  });
});
