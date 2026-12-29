// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  PaymentsBoard,
  type BoardGroup,
} from '@/components/workspace/panels/leasing/PaymentsBoard';
import { ToastProvider } from '@/components/ui/Toast';

const mocks = vi.hoisted(() => ({
  charge: vi.fn(),
  payment: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace, refresh: mocks.refresh }),
  usePathname: () => '/properties/property/payments',
}));
vi.mock('@/lib/local-day', () => ({ localToday: () => '2026-10-21' }));
vi.mock('@/app/(manager)/payments/actions', () => ({
  saveChargeAction: mocks.charge,
  endChargeAction: vi.fn(),
  saveExtraAction: vi.fn(),
  removeExtraAction: vi.fn(),
  extraChoicesAction: async () => null,
  savePaymentAction: mocks.payment,
  removePaymentAction: vi.fn(),
}));
const group: BoardGroup = {
  leaseId: 'lease',
  label: 'Active lease',
  place: 'Unit 4B',
  active: true,
  tenantNames: 'Jamie Doe',
  balanceCents: 0,
  rows: [],
  payments: [],
};
const boardProps = {
  propertyId: 'property',
  unitId: 'unit',
  balanceCents: 0,
  providerLabel: 'Connected',
  providerConnected: true,
  tenants: [],
  groups: [group],
  summary: null,
  openRecord: false,
};
beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('workspace action dialogs', () => {
  it('adds a charge to the lease on screen, and says so', async () => {
    mocks.charge.mockResolvedValue({ saved: true });
    const user = userEvent.setup();
    const { container } = render(
      <ToastProvider>
        <PaymentsBoard {...boardProps} />
      </ToastProvider>,
    );
    await user.click(screen.getByRole('button', { name: 'Add charge' }));
    const dialog = screen.getByRole('dialog', { name: 'Add charge' });
    expect(
      within(dialog).getByRole('button', { name: 'Cancel' }).closest('.dialog-foot'),
    ).toBeTruthy();
    await user.type(within(dialog).getByRole('textbox', { name: 'Description' }), 'Pet fee');
    await user.type(within(dialog).getByRole('textbox', { name: 'Amount' }), '150.00');
    await user.click(within(dialog).getByRole('button', { name: 'Add charge' }));
    await waitFor(() => expect(mocks.charge).toHaveBeenCalledOnce());
    const [chargeId, data] = mocks.charge.mock.calls[0] as [null, FormData];
    expect(chargeId).toBeNull();
    expect(Object.fromEntries(data)).toEqual({
      key: expect.stringMatching(/^[0-9a-f]{24}$/),
      leaseId: 'lease',
      way: 'once',
      kind: 'OTHER',
      date: '2026-10-21',
      description: 'Pet fee',
      amount: '150.00',
    });
    await waitFor(() =>
      expect(container.querySelector('.toast')?.textContent).toContain('Charge added'),
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  it('records a payment for the lease on screen, and starts over after a cancel', async () => {
    mocks.payment.mockResolvedValue({ saved: true });
    window.history.replaceState(null, '', '/properties/property/payments?unit=unit&record=1');
    const user = userEvent.setup();
    const { container } = render(
      <ToastProvider>
        <PaymentsBoard {...boardProps} openRecord />
      </ToastProvider>,
    );
    const dialog = () => screen.getByRole('dialog', { name: 'Record payment' });
    const amount = () =>
      within(dialog()).getByRole('textbox', { name: /^Amount/ }) as HTMLInputElement;
    await user.type(amount(), '200.00');
    await user.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.payment).not.toHaveBeenCalled();
    // Reloading the page does not open it again.
    expect(window.location.search).toBe('?unit=unit');
    await user.click(screen.getByRole('button', { name: 'Record payment' }));
    expect(amount().value).toBe('');
    await user.type(amount(), '250.00');
    await user.click(within(dialog()).getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(mocks.payment).toHaveBeenCalledOnce());
    const [paymentId, data] = mocks.payment.mock.calls[0] as [null, FormData];
    expect(paymentId).toBeNull();
    expect(Object.fromEntries(data)).toMatchObject({ leaseId: 'lease', amount: '250.00' });
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledOnce());
    await waitFor(() =>
      expect(container.querySelector('.toast')?.textContent).toContain('Payment recorded'),
    );
  });
});
