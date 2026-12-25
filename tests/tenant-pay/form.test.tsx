// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const actions = vi.hoisted(() => ({
  payRentAction: vi.fn(),
  addPaymentMethodAction: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock('@/app/(tenant)/pay/actions', () => actions);
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: actions.refresh }) }));
import { PaymentMethods, PayForm } from '@/app/(tenant)/pay/PayForm';
import { PaymentNotice } from '@/app/(tenant)/pay/PaymentNotice';
import { ToastProvider } from '@/components/ui/Toast';
import { buildAmountDue } from '@/lib/tenant-pay/core';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const renderPay = () =>
  render(
    <PayForm
      leaseId="isolated-demo-lease"
      asked="what-was-due"
      totalDueCents={185000}
      passFees
      methods={[]}
    />,
  );

describe('payment review and validation', () => {
  it('shows one payment-method entry point until its chooser is opened', async () => {
    render(<PaymentMethods methods={[]} />);
    expect(screen.getByText('None saved')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Add bank account' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add card' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Add a payment method' }));
    const chooser = screen.getByRole('dialog', { name: 'Add a payment method' });
    expect(within(chooser).getByRole('button', { name: 'Add bank account' })).toBeTruthy();
    expect(within(chooser).getByRole('button', { name: 'Add card' })).toBeTruthy();
  });

  it('names what is saved, and offers to save only what is not', async () => {
    const methods = [
      {
        id: 'mine',
        type: 'card' as const,
        label: 'Card ••••4242',
        last4: '4242',
        provider: 'mock',
      },
    ];
    const { unmount } = render(<PaymentMethods methods={methods} />);
    expect(screen.queryByText('None saved')).toBeNull();
    expect(screen.getByText('Card ••••4242')).toBeTruthy();
    unmount();
    const { container } = render(
      <PayForm
        leaseId="fixture"
        asked="what-was-due"
        totalDueCents={1000}
        passFees
        methods={methods}
      />,
    );
    const save = () => screen.queryByRole('checkbox', { name: 'Save this payment method' });
    // The saved one comes first.
    expect(new FormData(container.querySelector('form')!).get('paymentMethodId')).toBe('mine');
    expect(save()).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: /^Bank transfer/ }));
    expect(save()).toBeTruthy();
    expect(new FormData(container.querySelector('form')!).get('method')).toBe('ach');
  });

  it('announces successful payment through the shared toast without hiding receipt feedback', () => {
    render(
      <ToastProvider>
        <PaymentNotice
          tone="success"
          code="pending"
          text="Bank payment started."
          toastText="Payment of $500 submitted"
        />
      </ToastProvider>,
    );
    expect(screen.getByText('Payment of $500 submitted')).toBeTruthy();
    expect(screen.getByText('Bank payment started.')).toBeTruthy();
  });

  it('directs server amount errors to Amount and other failures to their alert', () => {
    const { rerender } = render(
      <>
        <input name="amount" aria-label="Amount" />
        <PaymentNotice tone="error" code="invalid-amount" text="Invalid amount" />
      </>,
    );
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Amount' }));
    rerender(<PaymentNotice tone="error" code="payment-failed" text="Nothing was charged." />);
    expect(document.activeElement?.textContent).toBe('Nothing was charged.');
    expect(screen.getByRole('alert').textContent).toBe('Nothing was charged.');
  });

  it('locks native submission synchronously and restores review after browser Back', async () => {
    const user = userEvent.setup();
    renderPay();
    await user.click(screen.getByRole('button', { name: 'Pay $1,850' }));
    const confirm = within(screen.getByRole('dialog', { name: 'Confirm payment' })).getByRole(
      'button',
      { name: 'Pay $1,850' },
    );
    const form = confirm.closest('form')!;
    const first = new SubmitEvent('submit', {
      bubbles: true,
      cancelable: true,
      submitter: confirm,
    });
    fireEvent(form, first);
    expect(first.defaultPrevented).toBe(false);
    const submitting = screen.getByRole('button', { name: /^Submitting payment/ });
    expect((submitting as HTMLButtonElement).disabled).toBe(true);
    expect(submitting.getAttribute('aria-busy')).toBe('true');
    const duplicate = new SubmitEvent('submit', {
      bubbles: true,
      cancelable: true,
      submitter: submitting,
    });
    fireEvent(form, duplicate);
    expect(duplicate.defaultPrevented).toBe(true);
    fireEvent(window, new PageTransitionEvent('pageshow', { persisted: true }));
    expect(screen.getByRole('button', { name: 'Pay $1,850' })).toBeTruthy();
    expect(form.getAttribute('aria-busy')).toBe('false');
  });

  it('focuses invalid Amount on attempted submission and never submits', () => {
    renderPay();
    const amount = screen.getByRole('textbox', { name: 'Amount' });
    fireEvent.change(amount, { target: { value: '0' } });
    fireEvent.submit(amount.closest('form')!);
    expect(document.activeElement).toBe(amount);
    expect(actions.payRentAction).not.toHaveBeenCalled();
  });

  it('starts with what is left beside money on its way, and takes no more than that', () => {
    const { totalDueCents } = buildAmountDue(
      [{ leaseId: 'fixture', kind: 'RENT', amountCents: 185000, dueDate: new Date('2026-11-01') }],
      [{ leaseId: 'fixture', amountCents: 50000, status: 'PENDING' }],
    );
    render(
      <PayForm
        leaseId="fixture"
        asked="what-was-due"
        totalDueCents={totalDueCents}
        passFees={false}
        methods={[]}
      />,
    );
    const amount = screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
    expect(amount.value).toBe('1350.00');
    expect(screen.getByRole('button', { name: 'Pay $1,350' })).toBeTruthy();
    fireEvent.change(amount, { target: { value: '1350.01' } });
    expect(screen.getByRole('alert').textContent).toBe('Enter an amount from $0.01 to $1,350.');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Pay' }).disabled).toBe(true);
  });

  it('keeps partial rent and provider total distinct with fees disabled', async () => {
    render(
      <PayForm
        leaseId="fixture"
        asked="what-was-due"
        totalDueCents={97325}
        passFees={false}
        methods={[]}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /^Card/ }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount' }), {
      target: { value: '200.25' },
    });
    await user.click(screen.getByRole('button', { name: 'Pay $200.25' }));
    const review = screen.getByRole('dialog', { name: 'Confirm payment' });
    expect(review.textContent).toContain('Total charged$200.25');
    expect(review.textContent).not.toContain('Card fee');
  });

  it('Enter in Amount opens review focused on Cancel and never pays; Cancel restores the Pay trigger', async () => {
    const user = userEvent.setup();
    renderPay();
    await user.click(screen.getByRole('textbox', { name: 'Amount' }));
    await user.keyboard('{Enter}');
    const review = screen.getByRole('dialog', { name: 'Confirm payment' });
    expect(document.activeElement).toBe(within(review).getByRole('button', { name: 'Cancel' }));
    expect(review.textContent).toContain('Pay withBank transfer (ACH)');
    expect(review.textContent).toContain('Amount$1,850');
    expect(actions.payRentAction).not.toHaveBeenCalled();
    await user.click(within(review).getByRole('button', { name: 'Cancel' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Pay $1,850' })),
    );
  });

  it('rejects invalid amounts and reviews the updated card fee after dismissal and method change', async () => {
    const user = userEvent.setup();
    renderPay();
    const amount = screen.getByRole('textbox', { name: 'Amount' });
    for (const value of ['0', '1850.01', '1.234', 'bad']) {
      fireEvent.change(amount, { target: { value } });
      expect(amount.getAttribute('aria-invalid')).toBe('true');
      expect(screen.getByRole('alert').textContent).toBe('Enter an amount from $0.01 to $1,850.');
      // Nothing is named that cannot be paid.
      expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Pay' }).disabled).toBe(true);
    }
    fireEvent.change(amount, { target: { value: '1000.00' } });
    await user.click(screen.getByRole('button', { name: 'Pay $1,000' }));
    fireEvent(
      screen.getByRole('dialog', { name: 'Confirm payment' }),
      new Event('cancel', { cancelable: true }),
    );
    await user.click(screen.getByRole('radio', { name: /^Card/ }));
    expect(screen.queryByRole('dialog', { name: 'Confirm payment' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Pay $1,029' }));
    expect(screen.getByRole('dialog', { name: 'Confirm payment' }).textContent).toContain(
      'Card fee (2.9%)$29',
    );
    expect(actions.payRentAction).not.toHaveBeenCalled();
  });

  it('allows a native POST only after explicit confirmation with the original payment fields', async () => {
    renderPay();
    const form = screen.getByRole('textbox', { name: 'Amount' }).closest('form')!;
    const implicit = new SubmitEvent('submit', { bubbles: true, cancelable: true });
    fireEvent(form, implicit);
    expect(implicit.defaultPrevented).toBe(true);
    const confirm = within(screen.getByRole('dialog', { name: 'Confirm payment' })).getByRole(
      'button',
      { name: 'Pay $1,850' },
    );
    const explicit = new SubmitEvent('submit', {
      bubbles: true,
      cancelable: true,
      submitter: confirm,
    });
    fireEvent(form, explicit);
    expect(explicit.defaultPrevented).toBe(false);
    expect(form.getAttribute('action')).toBe('/pay/submit');
    expect(form.getAttribute('method')).toBe('post');
    const submitted = new FormData(form);
    expect(submitted.get('leaseId')).toBe('isolated-demo-lease');
    expect(submitted.get('amount')).toBe('1850.00');
    expect(submitted.get('confirmPayment')).toBe('yes');
    expect(actions.payRentAction).not.toHaveBeenCalled();
  });
});
