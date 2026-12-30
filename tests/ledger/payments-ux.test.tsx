// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
const mocks = vi.hoisted(() => ({
  overview: vi.fn(),
  payment: vi.fn(),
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
  loadPayment: mocks.payment,
}));
vi.mock('@/lib/ledger/received', () => ({ payableLeases: mocks.payable }));
vi.mock('@/lib/autopay/office', async (original) => ({
  ...(await original<typeof import('@/lib/autopay/office')>()),
  tenantAutopays: mocks.autopays,
}));
vi.mock('@/lib/payments/provider', () => ({ providerOf: async () => ({ payout: vi.fn() }) }));
vi.mock('@/lib/income/repeats', () => ({ enterDueIncome: vi.fn() }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/app/(manager)/payments/actions', () => ({
  applyLateFeeAction: vi.fn(),
  savePaymentAction: vi.fn(),
  removePaymentAction: vi.fn(),
  saveRefundAction: vi.fn(),
  removeRefundAction: vi.fn(),
  runPayoutsAction: vi.fn(),
}));
import PaymentsPage from '@/app/(manager)/payments/page';
import { entries, online } from '../payments/shown';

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
      lastPaymentId: status === 'PENDING' ? null : `payment-${status}`,
    })),
    rentDueCents: 450000,
    rentPaidCents: 150000,
    outstandingCents: 300000,
    lateCents: 150000,
    openCount: 2,
    lateCount: 1,
    payouts: [],
    payoutReadyCents: 0,
    sent: [],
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
  it('opens the refund of the last payment over the list', async () => {
    const page = async (params: Record<string, string>) =>
      render(await PaymentsPage({ searchParams: Promise.resolve(params) }));
    const scope = { month: '2026-10', propertyId: 'property', unitId: 'unit' };
    const { container, unmount } = await page(scope);
    expect(mocks.payment).not.toHaveBeenCalled();
    const refund = async (lease: string) => {
      const row = within(container.querySelector(`tr[data-lease="${lease}"]`) as HTMLElement);
      const menu = row.queryByLabelText(`Actions for ${lease} Tenant`);
      if (menu) await userEvent.click(menu);
      return row.queryByRole('link', { name: 'Refund' })?.getAttribute('href');
    };
    // Whatever is still open on the lease, what they paid can go back.
    expect(await refund('LATE')).toContain('refund=payment-LATE');
    expect(await refund('PENDING')).toBeUndefined();
    const href = (await refund('PAID'))!;
    const asked = Object.fromEntries(new URL(href, 'http://app.test').searchParams);
    expect(asked).toEqual({ ...scope, size: '25', page: '1', refund: 'payment-PAID' });
    unmount();

    const lease = { id: 'PAID', balanceCents: 0, active: true };
    const rent = online({ id: 'payment-PAID', amountCents: 150_000, cardFeeCents: 4_350 });
    const [payment] = entries([rent], { applied: { 'payment-PAID': 150_000 } });
    mocks.payment.mockResolvedValue({ payment, lease });
    const { unmount: close } = await page(asked);
    expect(mocks.payment).toHaveBeenCalledExactlyOnceWith('org', 'payment-PAID', expect.any(Date));
    const dialog = within(screen.getByRole('dialog', { name: 'Refund payment' }));
    expect(dialog.getByRole<HTMLInputElement>('textbox', { name: 'Amount' }).value).toBe(
      '1,500.00',
    );
    expect(dialog.getByText('Plus $43.50 card fee · Leaves $1,500.00 open')).toBeTruthy();
    expect(screen.getByRole('table', { name: 'Rent roll' })).toBeTruthy();
    close();

    // One that is gone by now, or was never theirs, leaves the list as it is.
    const [gone] = entries([{ ...rent, status: 'REFUNDED' }]);
    for (const found of [null, { payment: gone, lease }]) {
      mocks.payment.mockResolvedValue(found);
      const { unmount: leave } = await page(asked);
      expect(screen.getByRole('table', { name: 'Rent roll' })).toBeTruthy();
      expect(screen.queryByRole('dialog')).toBeNull();
      leave();
    }
  });
});
