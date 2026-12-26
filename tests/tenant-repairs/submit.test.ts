import { beforeEach, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  lease: vi.fn(),
  create: vi.fn(),
  photo: vi.fn(),
  tell: vi.fn(),
}));
vi.mock('@/lib/auth/server-session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/tenant-portal', () => ({ findTenantLeaseForPortal: mocks.lease }));
vi.mock('@/lib/maintenance', () => ({
  createRequestAsTenant: mocks.create,
  addRequestPhoto: mocks.photo,
  MaintenanceError: class MaintenanceError extends Error {},
}));
vi.mock('@/lib/maintenance/news', () => ({ repairWritten: mocks.tell }));
import { MaintenanceError } from '@/lib/maintenance';
import { POST } from '@/app/(tenant)/repairs/submit/route';
beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue({ role: 'TENANT', tenantId: 'own' });
  mocks.lease.mockResolvedValue({ unitId: 'own-unit' });
  mocks.create.mockResolvedValue({ id: 'created' });
});
const image = () => new File(['image'], 'tap.png', { type: 'image/png' });
async function post(patch: Record<string, string | File[]> = {}) {
  const form = new FormData();
  for (const [key, value] of Object.entries({
    category: 'Water',
    where: 'Kitchen',
    entry: 'home',
    urgency: 'HIGH',
    description: 'Sink leaking',
    ...patch,
  })) {
    if (Array.isArray(value)) for (const file of value) form.append(key, file);
    else form.set(key, value);
  }
  return POST(new Request('http://localhost/repairs/submit', { method: 'POST', body: form }));
}
it('requires a tenant session and scopes the request to the active lease unit', async () => {
  mocks.session.mockResolvedValue(null);
  expect((await post()).headers.get('Location')).toBe('/sign-in');
  expect(mocks.create).not.toHaveBeenCalled();
  mocks.session.mockResolvedValue({ role: 'TENANT' });
  expect((await post()).headers.get('Location')).toBe('/repairs?notice=submitted');
  expect(mocks.create.mock.calls[0][1]).toEqual({
    unitId: 'own-unit',
    title: 'Sink leaking',
    priority: 'HIGH',
    description:
      'Category: Water\nWhere: Kitchen\nEntry permission: I need to be home — call first\n\nSink leaking',
  });
});
it('takes a repair without a room', async () => {
  expect((await post({ where: '' })).headers.get('Location')).toBe('/repairs?notice=submitted');
  expect(mocks.create.mock.calls[0][1].description).not.toContain('Where:');
});
it.each([
  ['category', 'Invalid'],
  ['where', 'Attic of somebody else'],
  ['entry', 'invalid'],
  ['urgency', 'invalid'],
  ['description', '   '],
])('rejects invalid %s', async (key, value) => {
  expect((await post({ [key]: value })).headers.get('Location')).toBe(
    '/repairs/new?notice=invalid',
  );
  expect(mocks.create).not.toHaveBeenCalled();
});
it('rejects missing lease, excessive count and non-image files before mutation', async () => {
  mocks.lease.mockResolvedValue(null);
  expect((await post()).headers.get('Location')).toBe('/repairs/new?notice=no-lease');
  expect((await post({ photos: Array.from({ length: 6 }, image) })).headers.get('Location')).toBe(
    '/repairs/new?notice=too-many-photos',
  );
  expect(
    (await post({ photos: [new File(['x'], 'x.txt', { type: 'text/plain' })] })).headers.get(
      'Location',
    ),
  ).toBe('/repairs/new?notice=bad-photo');
  expect(mocks.create).not.toHaveBeenCalled();
  expect(mocks.tell).not.toHaveBeenCalled();
});
it.each([
  ['the repair', new MaintenanceError('Choose an image file')],
  ['the storage', new Error('S3 PUT failed (503)')],
])('keeps the repair and its other photos when %s refuses one', async (_, refusal) => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.photo.mockResolvedValueOnce({}).mockRejectedValueOnce(refusal).mockResolvedValueOnce({});
  const response = await post({ photos: [image(), image(), image()] });
  expect(response.status).toBe(303);
  expect(response.headers.get('Location')).toBe('/repairs?notice=photo-failed');
  expect(mocks.create).toHaveBeenCalledTimes(1);
  expect(mocks.photo).toHaveBeenCalledTimes(3);
  // The landlord hears of it at once, and of whatever photos it has.
  expect(mocks.tell).toHaveBeenCalledExactlyOnceWith(
    { role: 'TENANT', tenantId: 'own' },
    'created',
    { atOnce: true },
  );
  expect(log).toHaveBeenCalledWith('A photo of a repair could not be kept', refusal);
  log.mockRestore();
});
