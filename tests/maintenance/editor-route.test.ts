import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: { organizationId: 'org', role: 'MANAGER', subjectId: 'jordan' },
  area: vi.fn(),
  change: vi.fn(),
  comment: vi.fn(),
  photo: vi.fn(),
  load: vi.fn(),
  tell: vi.fn(),
  write: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.area }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }));
vi.mock('@/lib/maintenance/change', () => ({ changeRepair: mocks.change }));
vi.mock('@/lib/maintenance/service', () => ({
  addRequestComment: mocks.comment,
  addRequestPhoto: mocks.photo,
  getMaintenanceEditor: mocks.load,
}));
vi.mock('@/lib/maintenance/news', () => ({ repairWritten: mocks.write }));
vi.mock('@/lib/notifications/repair-news', () => ({ repairChanged: mocks.tell }));

import { POST } from '@/app/(manager)/maintenance/[id]/edit/data/route';
import { MaintenanceError } from '@/lib/maintenance/error';

const stored = {
  ...{ id: 'r', title: 'Leak', description: null, priority: 'NORMAL', status: 'NEW' },
  ...{ propertyId: 'maple', property: { id: 'maple', name: 'Maple Court' }, unit: null },
  ...{ vendorId: null, vendorName: null, vendor: null, bookedFor: null, completedAt: null },
  ...{ tenantId: null, tenant: null, photos: [], events: [] },
  createdAt: new Date('2026-12-20T12:00:00.000Z'),
  updatedAt: new Date('2026-12-21T12:00:00.000Z'),
};
const post = async (values: Record<string, string | File>) => {
  const body = new FormData();
  for (const [name, value] of Object.entries(values)) body.set(name, value);
  const request = new NextRequest('http://localhost/maintenance/r/edit/data', {
    method: 'POST',
    body,
  });
  const response = await POST(request, { params: Promise.resolve({ id: 'r' }) });
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  return response.json();
};
const pages = () => mocks.revalidate.mock.calls.flat();
const repairsOf = (id: string) => [`/properties/${id}`, `/properties/${id}/maintenance`];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.area.mockResolvedValue(mocks.session);
  mocks.load.mockResolvedValue(stored);
  mocks.change.mockResolvedValue({ propertyIds: ['elm', 'maple'] });
});

describe('the editor of a repair', () => {
  it('saves all of its fields at once, and shows what is saved everywhere it stands', async () => {
    const values = {
      ...{ title: ' Leak ', description: 'Drips', priority: 'HIGH', status: 'DONE', vendor: 'Al' },
      ...{ place: 'property:maple', finishedOn: '2026-12-27', tenantId: '' },
      ...{ reportedOn: '2026-12-20', updatedAt: '2026-12-21T12:00:00.000Z' },
    };
    expect(await post({ operation: 'save', ...values })).toMatchObject({
      message: 'Repair saved.',
      request: { id: 'r', updatedAt: '2026-12-21T12:00:00.000Z', entered: true, reporter: null },
    });
    expect(mocks.area).toHaveBeenCalledExactlyOnceWith('REPAIRS');
    expect(mocks.change).toHaveBeenCalledExactlyOnceWith(mocks.session, 'r', {
      ...{ ...values, title: 'Leak' },
      // A repair that is done has no field for the day somebody comes.
      bookedFor: undefined,
    });
    expect(mocks.load).toHaveBeenCalledExactlyOnceWith('org', 'r');
    expect(pages()).toEqual([
      '/maintenance',
      ...repairsOf('elm'),
      ...repairsOf('maple'),
      '/maintenance/r/edit',
    ]);
  });

  it('tells the tenant once that is saved, and nobody of what was not', async () => {
    mocks.change.mockRejectedValueOnce(new MaintenanceError('Check the year.', 'bookedFor'));
    expect(await post({ operation: 'save' })).toEqual({
      ...{ error: 'Check the year.', field: 'bookedFor' },
    });
    expect(mocks.tell).not.toHaveBeenCalled();
    expect(pages()).toEqual([]);
    await post({ operation: 'save' });
    expect(mocks.tell).toHaveBeenCalledExactlyOnceWith(mocks.session, 'r');
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it('keeps a comment and lets whoever reported it know', async () => {
    mocks.comment.mockRejectedValueOnce(new MaintenanceError('Write a comment.', 'comment'));
    expect(await post({ operation: 'comment', comment: '' })).toEqual({
      ...{ error: 'Write a comment.', field: 'comment' },
    });
    expect(mocks.write).not.toHaveBeenCalled();
    expect(await post({ operation: 'comment', comment: ' Called them ' })).toMatchObject({
      ...{ message: 'Comment added.', request: { id: 'r' } },
    });
    expect(mocks.comment).toHaveBeenLastCalledWith(mocks.session, 'r', 'Called them');
    expect(mocks.write).toHaveBeenCalledExactlyOnceWith(mocks.session, 'r');
    expect(mocks.tell).not.toHaveBeenCalled();
    expect(pages()).toEqual(['/maintenance', ...repairsOf('maple'), '/maintenance/r/edit']);
  });

  it('keeps a photo, once there is one', async () => {
    const wanted = { error: 'Choose a photo before uploading.' };
    expect(await post({ operation: 'photo' })).toEqual(wanted);
    expect(await post({ operation: 'photo', photo: 'no file' })).toEqual(wanted);
    expect(await post({ operation: 'photo', photo: new File([], 'empty.png') })).toEqual(wanted);
    expect(mocks.photo).not.toHaveBeenCalled();
    expect(
      await post({ operation: 'photo', photo: new File(['photo'], 'sink.png') }),
    ).toMatchObject({ message: 'Photo uploaded.', request: { id: 'r' } });
    const [who, id, photo] = mocks.photo.mock.calls[0];
    expect([who, id, photo.name]).toEqual([mocks.session, 'r', 'sink.png']);
  });

  it('answers without the repair where that is gone by now', async () => {
    mocks.load.mockResolvedValue(null);
    expect(await post({ operation: 'comment', comment: 'Called them' })).toEqual({
      message: 'Comment added.',
    });
  });

  it('says what it can’t do, and nothing of what goes on inside', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await post({ operation: 'burn' })).toEqual({ error: 'Choose a supported action.' });
    expect(await post({})).toEqual({ error: 'Choose a supported action.' });
    const fault = new Error('private database credentials');
    mocks.change.mockRejectedValue(fault);
    expect(await post({ operation: 'save' })).toEqual({
      error: 'The action could not be completed. Your input is still here. Try again.',
    });
    expect(log).toHaveBeenCalledExactlyOnceWith('A repair could not be saved', fault);
    log.mockRestore();
  });
});
