import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { DashboardView } from '@/components/dashboard/assemble';

const { load, guard, trouble, post } = vi.hoisted(() => ({
  post: vi.fn(async () => 0),
  load: vi.fn(),
  guard: vi.fn(),
  trouble: vi.fn(async (): Promise<string | null> => null),
}));
vi.mock('@/components/dashboard/assemble', () => ({
  loadDashboardView: load,
  initialsOf: () => 'AR',
}));
vi.mock('@/lib/auth/access', () => ({ requireManagerRole: guard }));
vi.mock('@/lib/notifications/history', () => ({ emailTrouble: trouble }));
vi.mock('@/lib/ledger', async (original) => ({
  ...(await original<typeof import('@/lib/ledger')>()),
  ensureRentCharges: post,
}));
import DashboardPage from '@/app/(manager)/dashboard/page';
import DashboardError from '@/app/(manager)/dashboard/error';
import { wordsOf } from '../support/line';

const empty: DashboardView = {
  monthLabel: 'October 2026',
  unitsOccupied: 0,
  unitsTotal: 0,
  propertyCount: 0,
  occupancyPercent: 0,
  overdueCents: 0,
  overdueLeaseCount: 0,
  openApplications: 0,
  openMaintenanceRequests: 0,
  urgentMaintenanceRequests: 0,
  collection: [],
  expiringLeases: [],
  activity: [],
  expiringSoonCount: 0,
  endingWithin60Count: 0,
  pastDueTenants: [],
  attention: [],
  properties: [],
  rentRoll: {
    dueCents: 0,
    paidCents: 0,
    openCents: 0,
    openCount: 0,
    lateCents: 0,
    lateCount: 0,
    lateTenants: [],
  },
  applicationCounts: { toReview: 0, awaitingConsent: 0, readyToScreen: 0, screening: 0, ready: 0 },
  urgentRequest: null,
};

describe('dashboard presentation', () => {
  it('keeps empty data explicit and passes organization and URL range to the real loader', async () => {
    guard.mockResolvedValue({ organizationId: 'org-current', name: 'Jordan Mills' });
    load.mockResolvedValue(empty);
    const html = renderToStaticMarkup(
      await DashboardPage({ searchParams: Promise.resolve({ range: '2Y' }) }),
    );
    expect(load).toHaveBeenLastCalledWith(
      'org-current',
      expect.any(Date),
      undefined,
      expect.any(Function),
      '2Y',
    );
    expect(html).toContain('No rent is due this month');
    expect(html).toContain('No active leases end in the next 90 days');
    expect(html).toContain('No rent is late');
    expect(html).toContain('No urgent repairs');
    expect(html).toContain('Add your first property');
    expect(html).toContain('No recent activity');
    expect(html).not.toContain('NaN');
  });

  it('separates open balances from rent late past grace and keeps identity-specific links', async () => {
    guard.mockResolvedValue({ organizationId: 'org-current', name: 'Jordan Mills' });
    load.mockResolvedValue({
      ...empty,
      rentRoll: {
        dueCents: 100000,
        paidCents: 75000,
        openCents: 30000,
        openCount: 2,
        lateCents: 25000,
        lateCount: 1,
        lateTenants: ['Chloe Fisher'],
      },
      openApplications: 3,
      applicationCounts: { ...empty.applicationCounts, toReview: 3, awaitingConsent: 1, ready: 2 },
      urgentRequest: {
        id: 'req-1',
        title: 'Kitchen sink leak',
        propertyName: 'Maple Court',
        unitLabel: 'Unit 4B',
        createdAt: new Date('2026-10-20T00:00:00Z'),
        assigned: false,
        photoCount: 1,
      },
      expiringLeases: [
        {
          id: 'lease-a',
          propertyId: 'property-a',
          unitId: 'unit-a',
          tenantName: 'Alex Rivera',
          propertyName: 'Maple Court',
          unitLabel: '4B',
          rentCents: 100000,
          endDate: new Date('2026-11-30'),
          daysUntil: 42,
        },
      ],
    });
    const html = renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('75% collected');
    expect(html).toContain('collected of $1,000 due this month');
    expect(wordsOf(html)).toContain('$300 open across 2 leases · 1 late');
    expect(wordsOf(html)).toContain('1 lease late · $250');
    expect(html).toContain('Chloe Fisher');
    expect(html).not.toContain('Review each ledger');
    expect(wordsOf(html)).toContain('1 awaiting consent · 2 ready');
    expect(wordsOf(html)).toContain('Kitchen sink leak · Maple Court · Unit 4B');
    expect(html).toContain('href="/maintenance/req-1/edit"');
    expect(html).toContain('href="/leases/lease-a"');
    expect(html).toContain('href="/properties/property-a/units/unit-a"');
    expect(html).toContain('href="/properties/property-a"');
    expect(html).toContain('href="/payments?filter=late"');
    // Renewals under 60 days use the warning tone.
    expect(html).toContain('<span class="badge warning">Nov 30 · 42 days</span>');
  });

  it('counts the last days of a lease', async () => {
    guard.mockResolvedValue({ organizationId: 'org-current', name: 'Jordan Mills' });
    const badge = async (daysUntil: number) => {
      load.mockResolvedValue({
        ...empty,
        expiringLeases: [
          {
            id: 'lease-a',
            propertyId: 'property-a',
            unitId: 'unit-a',
            tenantName: 'Alex Rivera',
            propertyName: 'Maple Court',
            unitLabel: '4B',
            rentCents: 100000,
            endDate: new Date('2026-11-30'),
            daysUntil,
          },
        ],
      });
      const html = renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({}) }));
      return /aria-label="(Lease ends [^"]*)"[^>]*><span class="badge \w+">([^<]*)</
        .exec(html)
        ?.slice(1);
    };
    expect(await badge(2)).toEqual(['Lease ends Nov 30, 2026, in 2 days', 'Nov 30 · 2 days']);
    expect(await badge(1)).toEqual(['Lease ends Nov 30, 2026, in 1 day', 'Nov 30 · 1 day']);
    expect(await badge(0)).toEqual(['Lease ends Nov 30, 2026, today', 'Ends today']);
  });

  it('says what is still to come instead of claiming that everything is paid', async () => {
    guard.mockResolvedValue({ organizationId: 'org-current', name: 'Jordan Mills' });
    const page = async (paidCents: number) => {
      load.mockResolvedValue({
        ...empty,
        rentRoll: { ...empty.rentRoll, dueCents: 125000, paidCents },
      });
      return renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({}) }));
    };
    const early = await page(25000);
    expect(early).toContain('No rent is late');
    expect(early.match(/\$1,000 due later this month/g)).toHaveLength(2);
    expect(early).not.toContain('All paid up');
    const done = await page(125000);
    expect(done).toContain('100% collected');
    expect(done).toContain('All paid up this month');
    expect(done).not.toContain('due later this month');
  });

  it('posts the rent of a new month before it reads it', async () => {
    guard.mockResolvedValue({ organizationId: 'org-current', name: 'Jordan Mills' });
    load.mockResolvedValue(empty);
    post.mockClear();
    load.mockClear();
    await DashboardPage({ searchParams: Promise.resolve({}) });
    expect(post).toHaveBeenCalledWith('org-current', expect.any(Date));
    expect(post.mock.invocationCallOrder[0]).toBeLessThan(load.mock.invocationCallOrder[0]);
  });

  it('points out automatic emails that don’t get out, and only then', async () => {
    guard.mockResolvedValue({ organizationId: 'org-current', name: 'Jordan Mills' });
    load.mockResolvedValue(empty);
    const page = async () =>
      renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({}) }));
    const calm = await page();
    expect(calm).not.toContain('Automatic emails');
    trouble.mockResolvedValueOnce('The mail server can’t be reached.');
    const html = await page();
    expect(html).toContain('The mail server can’t be reached.');
    expect(html).toContain('href="/notifications/automatic"');
  });

  it('renders each panel as a bordered card', async () => {
    guard.mockResolvedValue({ organizationId: 'org-current', name: 'Jordan Mills' });
    load.mockResolvedValue(empty);
    const html = renderToStaticMarkup(await DashboardPage({ searchParams: Promise.resolve({}) }));
    expect(html).toContain('class="summary-band"');
    for (const id of [
      'needs-heading',
      'history-heading',
      'occupancy-heading',
      'renewals-heading',
      'activity-heading',
    ]) {
      const before = html.slice(0, html.indexOf(`id="${id}"`));
      const tag = before.slice(before.lastIndexOf('<section'));
      expect(tag).toMatch(/^<section class="card\b/);
    }
  });

  it('provides a recoverable error with a direct property destination', () => {
    const html = renderToStaticMarkup(<DashboardError reset={() => {}} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain('Try again');
    expect(html).toContain('href="/properties"');
  });
});
