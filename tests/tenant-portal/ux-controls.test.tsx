// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AccountMenu } from '@/components/shell/AccountMenu';
import { EmailNotices } from '@/components/shell/EmailNotices';

const { setNotices, toast } = vi.hoisted(() => ({
  setNotices: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock('@/app/(auth)/sign-out/actions', () => ({ signOutAction: vi.fn() }));
vi.mock('@/components/shell/email-notices', () => ({ setEmailNoticesAction: setNotices }));
vi.mock('@/components/ui/Toast', () => ({ useToast: () => toast }));
afterEach(cleanup);

it('shows account context and returns focus when Escape closes the menu', () => {
  render(<AccountMenu initials="AR" name="Alex Rivera" description="Maple Court · Unit 4B" />);
  const trigger = screen.getByRole('button', { name: 'Account menu · AR' });
  fireEvent.click(trigger);
  expect(screen.getByText('Maple Court · Unit 4B')).toBeTruthy();
  const signOut = screen.getByRole('button', { name: 'Sign out' });
  signOut.focus();
  fireEvent.keyDown(signOut, { key: 'Escape' });
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
});

it('lets a tenant turn their emails off from the account menu', async () => {
  render(
    <AccountMenu initials="AR" name="Alex Rivera">
      <EmailNotices on />
    </AccountMenu>,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Account menu · AR' }));
  const notices = screen.getByRole('switch', { name: 'Email notices' });
  expect(notices.getAttribute('aria-checked')).toBe('true');
  fireEvent.click(notices);
  await waitFor(() => expect(setNotices).toHaveBeenCalledExactlyOnceWith(false));
  // It is still open: turning something off is no reason to leave.
  expect(screen.getByRole('button', { name: 'Sign out' })).toBeTruthy();
  setNotices.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(notices);
  await waitFor(() =>
    expect(toast.error).toHaveBeenCalledExactlyOnceWith('That was not saved. Try again.'),
  );
  expect(notices.getAttribute('aria-checked')).toBe('true');
});
