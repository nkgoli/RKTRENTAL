import { NextRequest } from 'next/server';
import { beforeEach, expect, it, vi } from 'vitest';

const findFirst = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => ({ organizationId: 'org', role: 'MANAGER' }),
}));
vi.mock('@/lib/db/client', () => ({ db: { unit: { findFirst } } }));

import { GET } from '@/app/(manager)/leases/draft-deleted/route';

const leadsTo = async (query: string, notice = 'draft-deleted') => {
  const response = await GET(
    new NextRequest(`https://example.test/leases/draft-deleted?notice=${notice}${query}`),
  );
  expect(response.status).toBe(303);
  return response.headers.get('Location');
};

beforeEach(() => {
  findFirst.mockReset().mockResolvedValue({ id: 'unit', propertyId: 'property' });
});

it('goes back to where the draft was deleted', async () => {
  expect(await leadsTo('')).toBe('/leases?tab=drafts&notice=draft-deleted');
  expect(findFirst).not.toHaveBeenCalled();
  expect(await leadsTo('&to=leasing&unit=unit')).toBe('/leasing?home=unit&notice=draft-deleted');
  expect(await leadsTo('&to=property&unit=unit')).toBe(
    '/properties/property/leases?notice=draft-deleted',
  );
  expect(await leadsTo('&to=unit&unit=unit')).toBe(
    '/properties/property/leases?unit=unit&notice=draft-deleted',
  );
});

it('goes back to the home a lease was removed from', async () => {
  expect(await leadsTo('&to=home&unit=unit')).toBe('/properties?home=unit&notice=draft-deleted');
  const removed = 'lease-removed';
  expect(await leadsTo('&to=home&unit=unit', removed)).toBe(
    '/properties?home=unit&notice=lease-removed',
  );
  // It was no draft, so it was not on that list.
  expect(await leadsTo('', removed)).toBe('/leases?notice=lease-removed');
  expect(await leadsTo('', 'made-up')).toBe('/leases?tab=drafts&notice=draft-deleted');
});

it('never names a home of somebody else', async () => {
  findFirst.mockResolvedValue(null);
  expect(await leadsTo('&to=leasing&unit=foreign')).toBe('/leases?tab=drafts&notice=draft-deleted');
  expect(findFirst).toHaveBeenCalledWith(
    expect.objectContaining({ where: { id: 'foreign', organizationId: 'org' } }),
  );
});
