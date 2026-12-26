// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ invite: vi.fn(), refresh: vi.fn() }));
vi.mock('@/app/(manager)/tenants/actions', () => ({ inviteTenantAction: mocks.invite }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
import { LoginCard } from '@/app/(manager)/tenants/[id]/LoginCard';
import { ToastProvider } from '@/components/ui';
import type { TenantLogin } from '@/lib/auth/accounts';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const mail = (state: 'sent' | 'kept' | 'failed' | 'unsure') => ({
  state,
  at: '2026-12-22T12:00:00.000Z',
  id: 'mail-1',
});
const none: TenantLogin = {
  state: 'none',
  email: null,
  contact: 'alex@example.test',
  taken: false,
  mail: null,
  expired: false,
};
const invited = { state: 'invited', email: 'alex@example.test', mail: mail('sent') } as const;
const show = (login: Partial<TenantLogin> = {}, mode: 'live' | 'sandbox' | 'off' = 'live') =>
  render(
    <ToastProvider>
      <LoginCard
        tenantId="tenant"
        name="Alex Wu"
        login={{ ...none, ...login }}
        mode={mode}
        setUp
        editHref="/tenants/tenant/edit"
      />
    </ToastProvider>,
  ).container.querySelector<HTMLElement>('#login')!;
const press = (name: string) => pressButton(name);

beforeEach(() => {
  browserParts();
  vi.clearAllMocks();
  mocks.invite.mockResolvedValue({ mail: mail('sent') });
});
afterEach(cleanup);

describe('a tenant’s login', () => {
  it('is one press away', async () => {
    expect(show().textContent).toContain('No login');
    await press('Send invite');
    expect(mocks.invite).toHaveBeenCalledWith('tenant', false);
    expect(await screen.findByText('Invite sent')).toBeTruthy();
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it('shows how far the invite got', () => {
    expect(show(invited).textContent).toMatch(/Invited.*alex@example\.test.*Emailed Dec 22, 2026/);
    expect(screen.getByRole('button', { name: 'Send again' })).toBeTruthy();
    cleanup();
    expect(show({ ...invited, expired: true }).textContent).toContain('Invite expired');
    cleanup();
    // The first link still works; the last email only did not leave.
    expect(show({ ...invited, mail: mail('failed') }).textContent).toMatch(/Invited.*Email failed/);
    cleanup();
    expect(show({ mail: mail('failed') }).textContent).toMatch(/No login.*Email failed/);
    expect(screen.getByRole('button', { name: 'Send invite' })).toBeTruthy();
    cleanup();
    show({ ...invited, mail: mail('kept') }, 'sandbox');
    expect(screen.getByRole('link', { name: 'View email to Alex Wu' }).getAttribute('href')).toBe(
      '/sandbox/mail/mail-1',
    );
  });

  it('needs nothing more once it is in use', () => {
    const card = show({ state: 'active', email: 'Alex@example.test' });
    expect(card.textContent).toContain('Active');
    expect(within(card).queryByRole('button')).toBeNull();
    expect(within(card).queryByRole('link')).toBeNull();
  });

  it('moves to a new email only when asked to', async () => {
    show({ state: 'active', email: 'old@example.test' });
    await press('Invite alex@example.test');
    const dialog = screen.getByRole('dialog', { name: 'Invite alex@example.test?' });
    expect(dialog.textContent).toContain(
      'old@example.test stops working. Alex Wu chooses a new password.',
    );
    expect(mocks.invite).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send invite' }));
    expect(mocks.invite).toHaveBeenCalledWith('tenant', true);
  });

  it('offers the way out when no invite can be sent', () => {
    show({ contact: null });
    expect(screen.getByRole('link', { name: 'Add email' }).getAttribute('href')).toBe(
      '/tenants/tenant/edit',
    );
    cleanup();
    expect(show({ taken: true }).textContent).toContain('Someone else signs in with this email.');
    expect(screen.getByRole('link', { name: 'Change email' })).toBeTruthy();
    cleanup();
    expect(show({}, 'off').textContent).toContain('Email isn’t set up.');
    expect(screen.getByRole('link', { name: 'Set up email' }).getAttribute('href')).toBe(
      '/integrations#payment-reminders',
    );
    expect(screen.queryByRole('button', { name: /invite/i })).toBeNull();
  });

  it('says why an invite did not go out', async () => {
    mocks.invite.mockResolvedValueOnce({ message: 'Just sent. Try again in a minute.' });
    show(invited);
    await press('Send again');
    expect(
      (await screen.findByText('Just sent. Try again in a minute.')).getAttribute('role'),
    ).toBe('alert');
    const problem = 'The mail server refused the address.';
    mocks.invite.mockResolvedValueOnce({ mail: { ...mail('failed'), problem } });
    await press('Send again');
    expect(await screen.findByText(`The email to Alex Wu failed. ${problem}`)).toBeTruthy();
    mocks.invite.mockRejectedValueOnce(new Error('offline'));
    await press('Send again');
    await waitFor(() =>
      expect(screen.getByText('The invite could not be sent. Try again.')).toBeTruthy(),
    );
  });
});
