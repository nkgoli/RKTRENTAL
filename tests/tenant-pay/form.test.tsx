// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { PayForm } from '@/app/(tenant)/pay/PayForm';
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
afterEach(cleanup);
const bank = { id: 'bank', type: 'ach' as const, last4: '6789', brand: null, funding: null };
const card = {
  id: 'card',
  type: 'card' as const,
  last4: '4242',
  brand: 'Visa',
  funding: 'credit',
};
const renderPay = (change: Partial<ComponentProps<typeof PayForm>> = {}) =>
  render(
    <PayForm
      leaseId="isolated-demo-lease"
      asked="what-was-due"
      totalDueCents={185000}
      feeRate={290}
      methods={[bank, card]}
      unconfirmed={[]}
      offer={{ takes: ['ach', 'card'], bankTakes: 'up to 4 business days' }}
      back="/pay"
      {...change}
    />,
  );

describe('payment review and validation', () => {
  it('asks for something to pay with first', () => {
    const { container } = renderPay({ methods: [], back: '/pay?now=1' });
    expect(container.querySelector('form')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    const add = screen.getAllByRole('link');
    expect(add.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      [
        'Add a bank accountNo fee · up to 4 business days',
        '/pay/methods/new?type=ach&back=%2Fpay%3Fnow%3D1',
      ],
      [
        'Add a cardNo fee for debit, 2.9% for credit',
        '/pay/methods/new?type=card&back=%2Fpay%3Fnow%3D1',
      ],
    ]);
    cleanup();
    renderPay({ methods: [], feeRate: 0 });
    expect(screen.getByRole('link', { name: /^Add a card/ }).textContent).toBe('Add a cardNo fee');
  });

  it('names what is saved, and starts with the first or the one just added', async () => {
    const { container, unmount } = renderPay();
    const chosen = (root = container) =>
      new FormData(root.querySelector('form')!).get('paymentMethodId');
    expect(chosen()).toBe('bank');
    expect(
      screen.getAllByRole('radio').map((radio) => radio.closest('label')!.textContent),
    ).toEqual(['Bank transfer (ACH)••••6789', 'Credit cardVisa ••••4242 · +$53.65 fee (2.9%)']);
    await userEvent.click(screen.getByRole('radio', { name: /^Credit card/ }));
    expect(chosen()).toBe('card');
    // Another one can still be added.
    for (const name of ['Add a bank account', 'Add a card'])
      expect(screen.getByRole('link', { name })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Edit payment methods' }).getAttribute('href')).toBe(
      '/pay/methods',
    );
    unmount();
    expect(chosen(renderPay({ added: 'card' }).container)).toBe('card');
    cleanup();
    expect(chosen(renderPay({ added: 'somebody-else’s' }).container)).toBe('bank');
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
    expect(screen.queryByRole('dialog', { name: 'Confirm payment' })).toBeNull();
  });

  it('starts with what is left beside money on its way, and takes no more than that', () => {
    const { totalDueCents } = buildAmountDue(
      [{ leaseId: 'fixture', kind: 'RENT', amountCents: 185000, dueDate: new Date('2026-11-01') }],
      [{ leaseId: 'fixture', amountCents: 50000, status: 'PENDING' }],
    );
    renderPay({ totalDueCents, feeRate: 0 });
    const amount = screen.getByRole<HTMLInputElement>('textbox', { name: 'Amount' });
    expect(amount.value).toBe('1350.00');
    expect(screen.getByRole('button', { name: 'Pay $1,350' })).toBeTruthy();
    fireEvent.change(amount, { target: { value: '1350.01' } });
    expect(screen.getByRole('alert').textContent).toBe('Enter an amount from $0.01 to $1,350.');
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Pay' }).disabled).toBe(true);
  });

  it('keeps partial rent and provider total distinct with fees disabled', async () => {
    renderPay({ totalDueCents: 97325, feeRate: 0 });
    const user = userEvent.setup();
    await user.click(screen.getByRole('radio', { name: /^Credit card/ }));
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
    expect(review.textContent).toContain('Pay withBank transfer (ACH)••••6789');
    expect(review.textContent).toContain('Amount$1,850');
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
    await user.click(screen.getByRole('radio', { name: /^Credit card/ }));
    expect(screen.queryByRole('dialog', { name: 'Confirm payment' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Pay $1,029' }));
    expect(screen.getByRole('dialog', { name: 'Confirm payment' }).textContent).toContain(
      'Card fee (2.9%)$29',
    );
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
    expect(Object.fromEntries(new FormData(form))).toEqual({
      leaseId: 'isolated-demo-lease',
      asked: 'what-was-due',
      paymentMethodId: 'bank',
      amount: '1850.00',
      confirmPayment: 'yes',
    });
  });
});
