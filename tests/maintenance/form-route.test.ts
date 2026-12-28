import { NextRequest } from 'next/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: { organizationId: 'org', role: 'MANAGER', subjectId: 'jordan' },
  area: vi.fn(),
  create: vi.fn(),
  photo: vi.fn(),
  tell: vi.fn(),
  revalidate: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({ requireArea: mocks.area }));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidate }));
vi.mock('@/lib/maintenance/service', () => ({
  addRequestPhoto: mocks.photo,
  createRequestAsManager: mocks.create,
}));
vi.mock('@/lib/notifications/repair-news', () => ({ repairChanged: mocks.tell }));

import { POST } from '@/app/(manager)/maintenance/form/route';
import { MaintenanceError } from '@/lib/maintenance/error';

const values = {
  ...{ place: 'unit:4b', title: ' Leak ', description: '', priority: 'HIGH', tenantId: 'alex' },
  ...{ reportedOn: '2026-12-20', vendor: '', returnTo: '/maintenance' },
};
const post = async (over: Record<string, string | File> = {}) => {
  const body = new FormData();
  for (const [name, value] of Object.entries({ ...values, ...over })) body.set(name, value);
  const request = new NextRequest('http://localhost/maintenance/form', { method: 'POST', body });
  return (await POST(request)).json();
};
const written = () => mocks.create.mock.lastCall?.[1];

beforeEach(() => {
  vi.resetAllMocks();
  mocks.area.mockResolvedValue(mocks.session);
  mocks.create.mockResolvedValue({ id: 'r', status: 'NEW', propertyId: 'maple' });
});

describe('the form for a new repair', () => {
  it('writes down everything it asks for in one go', async () => {
    expect(await post()).toEqual({
      ...{ message: 'Repair recorded.', requestId: 'r', requestHref: '/maintenance#request-r' },
    });
    expect(mocks.area).toHaveBeenCalledExactlyOnceWith('REPAIRS');
    expect(mocks.create).toHaveBeenCalledExactlyOnceWith(mocks.session, {
      ...{ at: { unitId: '4b' }, title: 'Leak', description: '', priority: 'HIGH' },
      ...{ tenantId: 'alex', reportedOn: '2026-12-20', vendor: '' },
    });
    expect(mocks.revalidate.mock.calls.flat()).toEqual([
      ...['/maintenance', '/properties/maple', '/properties/maple/maintenance'],
    ]);
    // Nobody is on it yet, and no photo came with it.
    expect(mocks.tell).not.toHaveBeenCalled();
    expect(mocks.photo).not.toHaveBeenCalled();
  });

  it('can be about a whole building, and comes from the manager unless a tenant is named', async () => {
    await post({ place: 'property:maple', tenantId: '' });
    expect(written()).toMatchObject({ at: { propertyId: 'maple' }, tenantId: null });
    await post({ place: '' });
    expect(written()).toMatchObject({ at: null });
  });

  it('tells the tenant where somebody is on it already', async () => {
    mocks.create.mockResolvedValue({ id: 'r', status: 'ASSIGNED', propertyId: 'maple' });
    await post({ vendor: ' Keyline Services ' });
    expect(written()).toMatchObject({ vendor: 'Keyline Services' });
    expect(mocks.tell).toHaveBeenCalledExactlyOnceWith(mocks.session, 'r');
  });

  it('leads back to the repair on the page it was opened from', async () => {
    const back = async (returnTo: string) => (await post({ returnTo })).requestHref;
    expect(await back('/properties/p/maintenance?unit=u#top')).toBe(
      '/properties/p/maintenance?unit=u#request-r',
    );
    expect(await back('/tenants/alex')).toBe('/tenants/alex#request-r');
    expect(await back('https://example.com')).toBe('/maintenance#request-r');
  });

  it('keeps a photo, and the repair also without it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const photo = new File(['photo'], 'sink.png');
    expect((await post({ photo })).message).toBe('Repair recorded.');
    expect(mocks.photo.mock.calls[0].slice(0, 2)).toEqual([mocks.session, 'r']);
    mocks.photo.mockRejectedValue(new Error('storage unavailable'));
    // It is there now: sent once more, it would be there twice.
    expect(await post({ photo })).toEqual({
      message:
        'Repair recorded, but the photo could not be uploaded. Open the repair to add it again.',
      ...{ requestId: 'r', requestHref: '/maintenance#request-r' },
    });
    expect(log).toHaveBeenCalledOnce();
    await post({ photo: new File([], '') });
    expect(mocks.photo).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it('says which field to put right, and nothing of what goes on inside', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.create.mockRejectedValueOnce(new MaintenanceError('Enter a title.', 'title'));
    expect(await post()).toEqual({ error: 'Enter a title.', field: 'title' });
    mocks.create.mockRejectedValueOnce(new Error('private database credentials'));
    expect(await post()).toEqual({
      error: 'The repair could not be saved. Your changes are still here. Try again.',
    });
    expect(log).toHaveBeenCalledOnce();
    expect(mocks.revalidate).not.toHaveBeenCalled();
    log.mockRestore();
  });
});
