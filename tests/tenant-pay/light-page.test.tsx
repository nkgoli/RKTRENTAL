import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';

const load = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/access', () => ({
  requireTenantRole: async () => ({ tenantId: 'own', organizationId: 'org', name: 'Live tenant' }),
}));
vi.mock('@/lib/tenant-pay', async (original) => ({
  ...(await original<typeof import('@/lib/tenant-pay')>()),
  loadTenantPayView: load,
}));
vi.mock('@/app/(tenant)/pay/PayForm', () => ({
  PayForm: ({ totalDueCents }: { totalDueCents: number }) => <p>Source amount {totalDueCents}</p>,
  AddPaymentMethods: () => <p>Add methods</p>,
}));
import Pay from '@/app/(tenant)/pay/page';

const fixture = () => ({
  leaseId: 'fixture',
  propertyName: 'Source property',
  unitLabel: '7',
  graceDays: 5,
  passFees: false,
  methods: [],
  over: false,
  hadAutopay: false,
  amountDue: {
    dueDate: new Date('2026-11-01'),
    totalDueCents: 181047,
    pendingCents: 25000,
    lines: [
      {
        label: 'November rent',
        dueDate: new Date('2026-11-01'),
        paidCents: 50000,
        outstandingCents: 206047,
      },
    ],
  },
  receipts: ['SUCCEEDED', 'PENDING', 'FAILED', 'REFUNDED'].map((status, i) => ({
    paymentId: String(i),
    label: `Source receipt ${i}`,
    date: new Date('2026-10-03'),
    amountCents: 50000,
    status,
    statusLabel: ['Paid', 'Pending', 'Failed', 'Refunded'][i],
  })),
});

it('renders source amounts, partial balance, pending funds and readable receipt outcomes', async () => {
  load.mockResolvedValue(fixture());
  const html = renderToStaticMarkup(
    await Pay({ searchParams: Promise.resolve({ notice: 'payment-duplicate' }) }),
  );
  for (const value of [
    'Source property',
    '181047',
    '$1,810.47',
    '$500 already paid',
    '$2,060.47',
    '<dt>On its way from the bank</dt><dd>−$250</dd>',
    'Paid',
    'Pending',
    'Failed',
    'Refunded',
    'That payment was already recorded. You weren’t charged again.',
    '/lease',
  ])
    expect(html).toContain(value);
  expect(html).not.toContain('$1,850');
  expect(html).not.toContain('Autopay');
  expect(html).not.toContain('Design reference');
});

it('asks for nothing while all of it is on its way', async () => {
  const view = fixture();
  // A lone rent is listed as soon as a part of it is on its way.
  view.amountDue.lines[0].paidCents = 0;
  load.mockResolvedValue(view);
  expect(renderToStaticMarkup(await Pay({ searchParams: Promise.resolve({}) }))).toContain(
    '<dt>On its way from the bank</dt><dd>−$250</dd>',
  );
  view.amountDue = {
    ...view.amountDue,
    dueDate: null as never,
    totalDueCents: 0,
    pendingCents: 206047,
  };
  load.mockResolvedValue(view);
  const html = renderToStaticMarkup(
    await Pay({ searchParams: Promise.resolve({ notice: 'nothing-due' }) }),
  );
  // The month that the money is for, not the one that is running.
  for (const text of [
    'Pay November rent',
    '</h2><span class="badge warning">Pending',
    '$2,060.47 is on its way from the bank.',
    'Nothing is left to pay. You weren’t charged.',
    'Add methods',
  ])
    expect(html).toContain(text);
  for (const text of ['all paid up', 'Source amount', 'Total due', 'race period', 'No late fee'])
    expect(html).not.toContain(text);
});

it('keeps no-active-lease recovery and all-paid method setup', async () => {
  load.mockResolvedValue(null);
  expect(renderToStaticMarkup(await Pay({ searchParams: Promise.resolve({}) }))).toContain(
    'Check again',
  );
  const view = fixture();
  view.amountDue = { ...view.amountDue, lines: [], totalDueCents: 0, pendingCents: 0 };
  view.receipts = [];
  load.mockResolvedValue(view);
  const html = renderToStaticMarkup(await Pay({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('all paid up');
  expect(html).toContain('Add methods');
  expect(html).toContain('No receipts yet.');
});

it('takes what is left from somebody who moved out, without the things of a running lease', async () => {
  const view = { ...fixture(), over: true };
  const { dueDate } = view.amountDue;
  view.amountDue.lines.push({ label: 'Late fee', dueDate, paidCents: 0, outstandingCents: 7500 });
  load.mockResolvedValue(view);
  const owing = renderToStaticMarkup(await Pay({ searchParams: Promise.resolve({}) }));
  for (const text of ['Pay your balance', 'Late fee', 'Source amount 181047', 'Recent receipts'])
    expect(owing).toContain(text);
  for (const text of ['Pay November rent', 'race period', 'No late fee'])
    expect(owing).not.toContain(text);

  // The heading has no month, so a single rent says which one it is.
  const only = { label: 'November rent', dueDate, paidCents: 0, outstandingCents: 181047 };
  view.amountDue = { ...view.amountDue, lines: [only], pendingCents: 0 };
  const rent = renderToStaticMarkup(await Pay({ searchParams: Promise.resolve({}) }));
  expect(rent).toContain('November rent');

  view.amountDue = { ...view.amountDue, lines: [], totalDueCents: 0 };
  const settled = renderToStaticMarkup(
    await Pay({ searchParams: Promise.resolve({ notice: 'paid' }) }),
  );
  expect(settled).toContain('all paid up');
  expect(settled).toContain('Payment received.');
  expect(settled).not.toContain('Add methods');
});

it.each([
  ['paid-not-saved', 'Payment received. The payment method could not be saved.'],
  ['pending-not-saved', 'Bank payment started. The payment method could not be saved.'],
])('keeps a payment apart from saving its method: %s', async (notice, text) => {
  load.mockResolvedValue(fixture());
  const html = renderToStaticMarkup(await Pay({ searchParams: Promise.resolve({ notice }) }));
  expect(html).toContain(text);
});

it('tells a tenant who had switched autopay on that nobody pays for them', async () => {
  load.mockResolvedValue({ ...fixture(), hadAutopay: true });
  const html = renderToStaticMarkup(await Pay({ searchParams: Promise.resolve({}) }));
  expect(html).toContain('Autopay isn’t available. Please pay here each month.');
  expect(html).toContain('Got it');
  expect(html).not.toContain('role="switch"');
});
