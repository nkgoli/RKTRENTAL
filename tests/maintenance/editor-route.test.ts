import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ save: vi.fn(), update: vi.fn(), tell: vi.fn() }));
vi.mock('@/lib/auth/access', () => ({
  requireManagerRole: vi.fn(async () => ({ organizationId: 'org', role: 'MANAGER' })),
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/maintenance/service', () => ({
  getMaintenanceEditor: vi.fn(async () => null),
  saveMaintenanceEditor: mocks.save,
  MaintenanceError: class extends Error {},
}));
vi.mock('@/components/maintenance/request-actions', () => ({ updateRequest: mocks.update }));
vi.mock('@/lib/notifications/repair-news', () => ({ repairChanged: mocks.tell }));
import { POST } from '@/app/(manager)/maintenance/[id]/edit/data/route';

const post = async (operation: string) => {
  const body = new FormData();
  for (const [key, value] of Object.entries({ operation, propertyId: 'p', scopeUnitId: 'u' }))
    body.set(key, value);
  const request = new NextRequest('https://app.example/maintenance/r/edit/data', {
    method: 'POST',
    body,
  });
  return (await POST(request, { params: Promise.resolve({ id: 'r' }) })).json();
};
beforeEach(() => vi.clearAllMocks());

it('lets the tenant know once the editor is saved', async () => {
  expect(await post('save')).toMatchObject({ message: 'Request saved.' });
  expect(mocks.tell).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ organizationId: 'org' }),
    'r',
  );
});

it('lets nobody know about a comment, or about what was not saved', async () => {
  mocks.update.mockResolvedValue({ message: 'Comment added.' });
  await post('comment');
  mocks.save.mockRejectedValue(new Error('not saved'));
  expect((await post('save')).error).toContain('Try again');
  expect(mocks.tell).not.toHaveBeenCalled();
});
