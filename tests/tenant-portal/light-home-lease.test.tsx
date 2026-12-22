import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const loaders = vi.hoisted(() => ({ home: vi.fn(), former: vi.fn(), lease: vi.fn() }));
vi.mock('@/lib/auth/access', () => ({ requireTenantRole: async () => ({ tenantId: 'own' }) }));
vi.mock('@/lib/tenant-portal', async (original) => ({
  ...(await original<typeof import('@/lib/tenant-portal')>()),
  loadTenantHome: loaders.home,
  loadFormerHome: loaders.former,
  loadTenantLease: loaders.lease,
}));
import Home from '@/app/(tenant)/home/page';
import Lease from '@/app/(tenant)/lease/page';

const term = { start: new Date('2026-01-01'), end: new Date('2026-12-31') };
const home = () => ({
  tenantName: 'Live Tenant',
  premises: 'Live House · Unit 7',
  property: { id: 'live-house', units: 7 },
  managerName: 'Live Manager',
  term,
  pay: {
    amountDue: { totalDueCents: 231047, pendingCents: 12345, dueDate: new Date('2026-11-01') },
    autopay: { enabled: false },
  },
  openRepair: {
    title: 'Live repair',
    status: 'ASSIGNED',
    createdAt: new Date('2026-10-01'),
    vendorName: 'Vendor',
  },
  notice: { kind: 'move-out', title: 'Recorded move-out', body: 'Source notice body' },
  activity: [
    { id: 'one', title: 'Pending payment', detail: 'Source ledger detail', tone: 'warning' },
  ],
});
const lease = () => ({
  tenantName: 'Live Tenant',
  managerName: 'Live Manager',
  premises: 'Live House · Unit 7',
  term,
  status: 'ACTIVE',
  monthlyRentCents: 231047,
  depositCents: 120000,
  autopayOn: false,
  coTenants: [],
  occupants: [],
  notice: null,
  photos: [],
  documents: [
    {
      id: 'pdf',
      name: 'Signed live lease.pdf',
      mimeType: 'application/pdf',
      createdAt: term.start,
      sizeBytes: 1200,
      previewUrl: '/api/files/pdf/preview',
      downloadUrl: '/api/files/pdf/download',
    },
    {
      id: 'other',
      name: 'Other document.txt',
      mimeType: 'text/plain',
      createdAt: term.start,
      sizeBytes: 120,
      previewUrl: '/api/files/other/preview',
      downloadUrl: '/api/files/other/download',
    },
  ],
});
beforeEach(() => {
  loaders.home.mockResolvedValue(home());
  loaders.lease.mockResolvedValue(lease());
});

it('renders live balances, pending funds, notices, repair progress and ledger activity', async () => {
  const html = renderToStaticMarkup(await Home());
  for (const text of [
    '$2,310.47',
    '$123.45 bank payment pending',
    'Live House · Unit 7',
    'Recorded move-out',
    'Source notice body',
    'Live repair',
    'Source ledger detail',
  ])
    expect(html).toContain(text);
  for (const href of ['/pay', '/lease', '/repairs', '/lease#documents'])
    expect(html).toContain(`href="${href}"`);
  expect(html).not.toContain('Alex Rivera');
  expect(html).toContain('stroke-width="1.7"');
  expect(html.match(/href="\/pay"/g)).toHaveLength(1);
  expect(html).not.toContain('>Pay rent<');
});
it('renders settled balance and omits absent repair and renewal content', async () => {
  const view = home();
  loaders.home.mockResolvedValue({
    ...view,
    openRepair: null,
    notice: null,
    activity: [],
    pay: {
      ...view.pay,
      amountDue: { totalDueCents: 0, pendingCents: 0 },
      autopay: { enabled: true },
    },
  });
  const html = renderToStaticMarkup(await Home());
  // Greets by first name, beside a drawing of the tenant's own home.
  expect(html).toContain('Welcome home, Live</h1>');
  expect(html).toContain('data-art="apartment"');
  expect(html).toContain('All paid up');
  expect(html).toContain('View receipts');
  expect(html).toContain('Autopay is on.');
  expect(html).toContain('No announcements yet.');
  expect(html).not.toContain('Open repair request');
  expect(html).not.toContain('Pay now');
});
it('preserves MIME-gated authenticated document links and conditional photo/occupant sections', async () => {
  const html = renderToStaticMarkup(await Lease({}));
  expect(html).toContain('href="/api/files/pdf/preview"');
  expect(html).toContain('target="_blank" rel="noreferrer"');
  expect(html).not.toContain('href="/api/files/other/preview"');
  expect(html).toContain('href="/api/files/other/download"');
  expect(html).not.toContain('id="photos"');
  expect(html).not.toContain('Occupants');
  expect(html).toContain('Live House · Unit 7');
  expect(html).toContain('$2,310.47');
  expect(html).toContain('Your lease');
});
it('retains move-out dates, enabled autopay, empty documents and authenticated photos', async () => {
  loaders.lease.mockResolvedValue({
    ...lease(),
    documents: [],
    occupants: ['Live Tenant', 'Other Occupant'],
    autopayOn: true,
    notice: {
      kind: 'move-out',
      title: 'Move-out soon',
      body: 'Recorded notice',
      noticeGivenAt: term.start,
      moveOutDate: term.end,
    },
    photos: [{ id: 'photo', url: '/lease/photos/photo', caption: 'Live room', name: 'room' }],
  });
  const html = renderToStaticMarkup(await Lease({}));
  for (const text of [
    'Occupants',
    'Other Occupant',
    'Notice given',
    'Move-out soon',
    'Recorded notice',
    'No documents yet.',
    '/lease/photos/photo',
    'id="photos"',
  ])
    expect(html).toContain(text);
  expect(html).not.toContain('set up in Pay');
});
it('offers route-specific retry for an unassigned tenant', async () => {
  loaders.home.mockResolvedValue(null);
  loaders.former.mockResolvedValue(null);
  loaders.lease.mockResolvedValue(null);
  for (const [page, route] of [
    [await Home(), '/home'],
    [await Lease({}), '/lease'],
  ] as const) {
    const html = renderToStaticMarkup(page);
    expect(html).toContain('No active lease yet');
    expect(html).toContain(`href="${route}"`);
  }
});

it('shows somebody who moved out what is left to pay and their papers, not the home', async () => {
  loaders.home.mockResolvedValue(null);
  const left = {
    leaseId: 'left',
    premises: 'Live House · Unit 7',
    property: { id: 'live-house', units: 7 },
    pay: {
      over: true,
      amountDue: { totalDueCents: 64_200, pendingCents: 0, dueDate: new Date('2026-09-01') },
      alsoDueCents: 0,
      autopay: null,
    },
  };
  loaders.former.mockResolvedValue(left);
  const owing = renderToStaticMarkup(await Home());
  for (const text of ['Balance', '$642', 'Pay now', 'href="/lease?lease=left#documents"'])
    expect(owing).toContain(text);
  for (const text of ['Welcome home', 'Rent due', 'Autopay', 'Request repair', 'No active lease'])
    expect(owing).not.toContain(text);

  left.pay.amountDue = { totalDueCents: 0, pendingCents: 0, dueDate: null as never };
  const settled = renderToStaticMarkup(await Home());
  expect(settled).toContain('All paid up');
  expect(settled).toContain('View receipts');

  loaders.lease.mockResolvedValue({ ...lease(), over: true, status: 'ENDED' });
  const past = renderToStaticMarkup(await Lease({}));
  for (const text of ['Past lease', 'Ended', 'Signed live lease.pdf']) expect(past).toContain(text);
  for (const text of ['Autopay', 'held', 'Record status']) expect(past).not.toContain(text);
});
