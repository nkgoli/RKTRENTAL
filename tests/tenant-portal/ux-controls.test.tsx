// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { AccountMenu } from '@/components/shell/AccountMenu';
import { EmailNotices } from '@/components/shell/EmailNotices';
import { RenewalNotice } from '@/app/(tenant)/home/RenewalNotice';

const { setNotices, toast } = vi.hoisted(() => ({
  setNotices: vi.fn(),
  toast: { error: vi.fn(), success: vi.fn() },
}));
vi.mock('@/app/(auth)/sign-out/actions', () => ({ signOutAction: vi.fn() }));
vi.mock('@/app/(tenant)/email-notices', () => ({ setEmailNoticesAction: setNotices }));
vi.mock('@/components/ui/Toast', () => ({ useToast: () => toast }));
afterEach(() => {
  cleanup();
  localStorage.clear();
});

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

it('persists a dismissal only for that lease term and uses the manager contact', () => {
  const props = {
    notice: { kind: 'renewal' as const, title: 'Renewal coming up', body: 'Your lease ends soon.' },
    storageKey: 'renewal:lease:2026',
    contactEmail: 'manager@example.com',
    managerName: 'Jordan',
  };
  const first = render(<RenewalNotice {...props} />);
  expect(screen.getByRole('link', { name: 'Ask about renewal' }).getAttribute('href')).toContain(
    'mailto:manager@example.com',
  );
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss renewal reminder' }));
  expect(screen.queryByText('Renewal coming up')).toBeNull();
  first.unmount();
  const next = render(<RenewalNotice {...props} />);
  expect(screen.queryByText('Renewal coming up')).toBeNull();
  next.rerender(<RenewalNotice {...props} storageKey="renewal:lease:2027" />);
  expect(screen.getByText('Renewal coming up')).toBeTruthy();
});
