import { beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import type { LeaseListItem } from '@/lib/leases/queries';
const fixture = vi.hoisted(() => ({ leases: [] as LeaseListItem[] }));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => ({ organizationId: 'org', role: 'MANAGER' }),
}));
vi.mock('@/lib/db/client', () => ({
  db: { $queryRaw: async () => [{ leaseId: 'lease-22', renewId: 'lease-0' }] },
}));
vi.mock('@/components/workspace/ScopeLine', () => ({ ScopeLine: () => null }));
vi.mock('@/components/shell/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('@/lib/leases/queries', async (original) => ({
  ...(await original<typeof import('@/lib/leases/queries')>()),
  leasesDb: () => ({
    list: async () => ({
      leases: fixture.leases,
      counts: { active: 22, expiring: 22, drafts: 1, ended: 1, awaiting: 0 },
      today: new Date('2026-10-19'),
    }),
  }),
}));
import LeasesPage from '@/app/(manager)/leases/page';
import { LeasesPanel } from '@/components/workspace/panels/leasing/LeasesPanel';
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
const scope = { propertyId: 'property-1', unitId: 'unit-1' };
beforeEach(() => {
  fixture.leases = Array.from(
    { length: 24 },
    (_, i) =>
      ({
        id: `lease-${i}`,
        status: i === 22 ? 'DRAFT' : i === 23 ? 'ENDED' : 'ACTIVE',
        eSignStatus: i === 22 ? 'NOT_SENT' : 'SIGNED',
        unitId: 'unit-1',
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-11-30'),
        term: 'FIXED',
        monthlyRent: '1850',
        unit: {
          number: '4B',
          isImplicit: false,
          property: { id: 'property-1', name: 'Maple Court' },
        },
        tenants: [
          {
            isPrimary: true,
            tenant: { id: `tenant-${i}`, name: `Tenant ${i}`, email: `t${i}@example.com` },
          },
        ],
        _count: { agreements: 0, notes: i === 22 ? 2 : 0 },
      }) as unknown as LeaseListItem,
  );
});
async function list(query: Record<string, string> = {}) {
  return renderToStaticMarkup(
    await LeasesPage({ searchParams: Promise.resolve({ ...scope, ...query }) }),
  );
}
it('filters and pages source rows while retaining scope and lease identity', async () => {
  const first = await list();
  expect(first).toContain('22 active leases');
  expect(first).not.toContain('data-lease="lease-22"');
  expect(first).toContain('/leases/lease-0?propertyId=property-1&amp;unitId=unit-1');
  expect(first).toContain('renew=lease-0');
  expect(first).toContain('property=property-1&amp;unit=unit-1');
  const second = await list({ page: '3' });
  expect(second).toContain('Tenant 21');
  expect(second).not.toContain('Tenant 0');
  expect(first).toContain('page=2');
  expect(second).toContain('22 of 22 active leases');
  expect(first).toContain('data-mobile="cards"');
  expect(first).not.toContain('Tenant 10');
  // Nothing left to do is plain text; only what still needs a signature is a badge.
  expect(first).toContain('>Signed</span>');
  expect(first).not.toMatch(/class="badge[^"]*">Signed/);
  expect(first).not.toContain('>View</a>');
});
it('search and empty reset preserve the selected view and scope', async () => {
  const match = await list({ q: 'Tenant 21' });
  expect(match).toContain('1 active lease');
  expect(match).not.toContain('Tenant 0');
  const empty = await list({ q: 'Missing', tab: 'drafts' });
  expect(empty).toContain('No leases match this view');
  expect(empty).toContain('/leases?propertyId=property-1&amp;unitId=unit-1&amp;tab=drafts');
  const draft = await list({ tab: 'drafts' });
  expect(draft).toContain('draft=lease-22');
  expect(draft).not.toContain('renew=lease-22');
  expect(draft).toContain('aria-label="Delete draft lease for Maple Court · Unit 4B"');
  expect(draft).toContain('Deletes the draft for Tenant 22 and its 2 notes.');
  expect(match).not.toContain('Delete draft lease');
  expect(await list({ tab: 'ended' })).toContain('Tenant 23');
  expect(await list({ tab: 'expiring' })).toContain('22 expiring leases');
});
it('scoped current, draft and past sections keep setup, resume and renewal context', async () => {
  const html = renderToStaticMarkup(await LeasesPanel({ organizationId: 'org', scope }));
  for (const text of [
    'Current',
    'Drafts',
    'Past',
    'Continue setup',
    'draft=lease-22',
    'renew=lease-0',
    'Delete draft lease for Maple Court · Unit 4B',
    'Deletes the draft for Tenant 22 and its 2 notes.',
    'propertyId=property-1&amp;unitId=unit-1&amp;property=property-1&amp;unit=unit-1',
  ])
    expect(html).toContain(text);
  fixture.leases = [];
  const empty = renderToStaticMarkup(await LeasesPanel({ organizationId: 'org', scope }));
  expect(empty).toContain('No leases yet');
  expect(empty).toContain('unit=unit-1');
});
it('says since when a lease goes from month to month, and never that it expires', async () => {
  const [lease] = fixture.leases;
  Object.assign(lease, { term: 'MONTHLY', endDate: new Date('2026-01-31') });
  const text = async (html: Promise<string>) => (await html).replace(/<[^>]+>|\u00a0/g, ' ');
  const since = /Month to month since Jan 1, 2026/g;
  expect((await text(list())).match(since)).toHaveLength(1);
  const panel = LeasesPanel({ organizationId: 'org', scope }).then(renderToStaticMarkup);
  expect((await text(panel)).match(since)).toHaveLength(1);
  // There is no end to renew it for, so its row only holds the renewal ready.
  expect(await list({ tab: 'expiring', q: 'Tenant 0' })).toContain('No leases match this view');
  const row = await list({ q: 'Tenant 0' });
  expect(row).toContain('Prepare renewal');
  expect(row).not.toContain('>Renew</a>');
});
it('treats a renewed lease as handled, then as past once the renewal starts', async () => {
  const [lease] = fixture.leases;
  const renewal = {
    ...lease,
    id: 'renewal',
    startDate: new Date('2026-12-01'),
    endDate: new Date('2027-11-30'),
  } as LeaseListItem;
  fixture.leases = [lease, renewal];
  const expiring = await list({ tab: 'expiring' });
  expect(expiring).toContain('No leases match this view');
  const active = await list();
  expect(active).toContain('>Next lease</a>');
  expect(active).toContain('/leases/renewal?propertyId=property-1&amp;unitId=unit-1');
  expect(active).not.toContain('renew=lease-0');
  expect(active).toContain('renew=renewal');

  const panel = async (now: string) => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(now) });
    const html = renderToStaticMarkup(await LeasesPanel({ organizationId: 'org', scope }));
    vi.useRealTimers();
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  };
  const before = await panel('2026-11-30T12:00:00Z');
  expect(before).toMatch(/Current 1 .*Nov 30, 2026.*Upcoming 1 .*Nov 30, 2027.*Drafts 0.*Past 0/);
  const after = await panel('2026-12-01T12:00:00Z');
  expect(after).toMatch(/Current 1 .*Nov 30, 2027.*Drafts 0.*Past 1 .*Nov 30, 2026.*Ended/);
  expect(after).not.toContain('Upcoming');
});
