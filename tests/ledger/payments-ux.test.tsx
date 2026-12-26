// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const mocks = vi.hoisted(() => ({
  overview: vi.fn(),
  refund: vi.fn(),
  payable: vi.fn(),
  autopays: vi.fn(),
}));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => ({ organizationId: 'org', role: 'MANAGER' }),
}));
vi.mock('@/components/workspace/ScopeLine', () => ({ ScopeLine: () => null }));
vi.mock('@/lib/ledger', async (original) => ({
  ...(await original<typeof import('@/lib/ledger')>()),
  ensureRentCharges: vi.fn(),
  loadPaymentsOverview: mocks.overview,
}));
vi.mock('@/lib/ledger/received', () => ({ payableLeases: mocks.payable }));
vi.mock('@/lib/autopay/office', async (original) => ({
  ...(await original<typeof import('@/lib/autopay/office')>()),
  tenantAutopays: mocks.autopays,
}));
vi.mock('@/lib/payments/provider', () => ({ providerOf: async () => ({ payout: vi.fn() }) }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/app/(manager)/payments/actions', () => ({
  applyLateFeeAction: vi.fn(),
  savePaymentAction: vi.fn(),
  removePaymentAction: vi.fn(),
  refundPaymentAction: mocks.refund,
  runPayoutsAction: vi.fn(),
}));
import PaymentsPage from '@/app/(manager)/payments/page';

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  mocks.autopays.mockResolvedValue([]);
  mocks.overview.mockResolvedValue({
    rows: ['PAID', 'LATE', 'PENDING'].map((status) => ({
      leaseId: status,
      tenantName: `${status} Tenant`,
      initials: 'AT',
      tenantId: `tenant-${status}`,
      propertyId: 'property',
      propertyName: 'Maple Court',
      unitLabel: 'Unit 1',
      singleUnit: false,
      dueDate: new Date('2026-10-01'),
      rentCents: 150000,
      outstandingCents: status === 'PAID' ? 0 : 150000,
      status,
      lateFeeEligible: status === 'LATE',
      lateFeeApplied: false,
      lastPaymentId: status === 'PAID' ? 'payment-paid' : null,
      lastPaymentCents: status === 'PAID' ? 150_000 : 0,
      lastCardFeeCents: status === 'PAID' ? 4_350 : 0,
    })),
    rentDueCents: 450000,
    rentPaidCents: 150000,
    outstandingCents: 300000,
    lateCents: 150000,
    openCount: 2,
    lateCount: 1,
    payouts: [],
    payoutReadyCents: 0,
    recentPayouts: [],
    unsent: [],
  });
});
afterEach(cleanup);
describe('payment rent roll actions', () => {
  it('makes ledger rows accessible, preserves amounts as text and limits visible payment actions', async () => {
    const { container } = render(
      await PaymentsPage({ searchParams: Promise.resolve({ month: '2026-10' }) }),
    );
    expect(screen.getByRole('table', { name: 'Rent roll' }).getAttribute('data-mobile')).toBe(
      'cards',
    );
    const paid = container.querySelector('tr[data-lease="PAID"]') as HTMLElement;
    const late = container.querySelector('tr[data-lease="LATE"]') as HTMLElement;
    const pending = container.querySelector('tr[data-lease="PENDING"]') as HTMLElement;
    expect(within(paid).getByRole('link', { name: 'PAID Tenant' }).getAttribute('href')).toBe(
      '/leases/PAID?tab=payments',
    );
    expect(within(paid).queryByRole('link', { name: '$1,500' })).toBeNull();
    expect(within(late).getByRole('link', { name: 'Record payment' })).toBeTruthy();
    expect(within(pending).getByRole('link', { name: 'Record payment' })).toBeTruthy();
    expect(within(paid).queryByRole('link', { name: 'Record payment' })).toBeNull();
    expect(screen.queryByRole('columnheader', { name: 'Due' })).toBeNull();
  });
  it('says which open rent autopay takes, and which it couldn’t', async () => {
    const dueDate = new Date('2026-10-01');
    const one = (leaseId: string, over: object = {}) => ({
      tenantId: `tenant-${leaseId}`,
      unitId: `unit-${leaseId}`,
      next: [{ leaseId, on: new Date('2026-09-28T10:00:00Z'), dueDate, cents: 150_000 }],
      failed: [],
      paused: false,
      ...over,
    });
    const paid = [{ leaseId: 'PAID', dueDate }];
    mocks.autopays.mockResolvedValue([
      one('PAID', { next: [], failed: paid }),
      one('LATE', { next: [], failed: [{ leaseId: 'LATE', dueDate }] }),
      one('PENDING'),
    ]);
    const status = async (month: string) => {
      const { container, unmount } = render(
        await PaymentsPage({ searchParams: Promise.resolve({ month }) }),
      );
      const cells = [...container.querySelectorAll('td[data-cell="status"]')];
      const says = cells.map((cell) => [...cell.children].map((part) => part.textContent));
      unmount();
      return says;
    };
    expect(await status('2026-10')).toEqual([
      ['Paid'],
      ['Late', 'Autopay failed'],
      ['Pending', 'Autopay Sep 28'],
    ]);
    // The list of another month is about that month's rent.
    expect(await status('2026-11')).toEqual([['Paid'], ['Late'], ['Pending']]);
  });
  it('does not call waived rent paid', async () => {
    const overview = await mocks.overview();
    mocks.overview.mockResolvedValue({
      ...overview,
      rows: [{ ...overview.rows[0], rentCents: 0 }, overview.rows[1]],
    });
    const { container } = render(await PaymentsPage({ searchParams: Promise.resolve({}) }));
    const status = (lease: string) =>
      container.querySelector(`tr[data-lease="${lease}"] [data-cell="status"]`)!.textContent;
    expect([status('PAID'), status('LATE')]).toEqual(['Waived', 'Late']);
  });
  it('opens the payment form over the list for the row it was asked for', async () => {
    mocks.payable.mockResolvedValue([
      { id: 'LATE', label: 'LATE Tenant · Unit 1', active: true, owesCents: 150000 },
      { id: 'PENDING', label: 'PENDING Tenant · Unit 1', active: true, owesCents: 150000 },
    ]);
    const page = async (params: Record<string, string>) =>
      render(await PaymentsPage({ searchParams: Promise.resolve(params) }));
    const { container, unmount } = await page({
      month: '2026-10',
      filter: 'open',
      propertyId: 'property',
      size: '50',
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.payable).not.toHaveBeenCalled();
    const late = container.querySelector('tr[data-lease="LATE"]') as HTMLElement;
    const href = within(late).getByRole('link', { name: 'Record payment' }).getAttribute('href')!;
    const asked = Object.fromEntries(new URL(href, 'http://app.test').searchParams);
    expect(asked).toEqual({
      month: '2026-10',
      filter: 'open',
      propertyId: 'property',
      size: '50',
      page: '1',
      record: 'LATE',
    });
    unmount();
    await page(asked);
    const dialog = within(screen.getByRole('dialog', { name: 'Record payment' }));
    expect((dialog.getByLabelText('Lease') as HTMLSelectElement).value).toBe('LATE');
    expect((dialog.getByLabelText('Amount') as HTMLInputElement).value).toBe('1,500.00');
    expect(screen.getByRole('table', { name: 'Rent roll' })).toBeTruthy();
  });
  it('names the other months whose owner payouts are still to be sent', async () => {
    mocks.overview.mockResolvedValue({
      ...(await mocks.overview()),
      unsent: [
        { month: '2026-09', readyCents: 185000 },
        { month: '2026-07', readyCents: 40000 },
      ],
    });
    render(await PaymentsPage({ searchParams: Promise.resolve({ propertyId: 'property' }) }));
    const others = within(screen.getByRole('list', { name: 'Other months' }));
    expect(others.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      expect.stringMatching(/^September 2026.*\$1,850/),
      expect.stringMatching(/^July 2026.*\$400/),
    ]);
    expect(others.getAllByRole('link')[0].getAttribute('href')).toBe(
      '/payments?month=2026-09&propertyId=property',
    );
  });
  it('requires a refund confirmation and submits the original payment and scope', async () => {
    const user = userEvent.setup();
    const { container } = render(
      await PaymentsPage({
        searchParams: Promise.resolve({ month: '2026-10', propertyId: 'property', unitId: 'unit' }),
      }),
    );
    const row = container.querySelector('tr[data-lease="PAID"]') as HTMLElement;
    await user.click(within(row).getByLabelText('Actions for PAID Tenant'));
    await user.click(within(row).getByRole('button', { name: 'Refund' }));
    expect(mocks.refund).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: 'Refund payment for PAID Tenant?' });
    expect(dialog.textContent).toContain(
      'The last payment of $1,500 goes back, with the $43.50 card fee.',
    );
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    await user.click(within(dialog).getByRole('button', { name: 'Refund payment' }));
    await waitFor(() => expect(mocks.refund).toHaveBeenCalledOnce());
    const form = mocks.refund.mock.calls[0][0] as FormData;
    expect(form.get('paymentId')).toBe('payment-paid');
    expect(form.get('month')).toBe('2026-10');
    expect(form.get('propertyId')).toBe('property');
    expect(form.get('unitId')).toBe('unit');
  });
});
