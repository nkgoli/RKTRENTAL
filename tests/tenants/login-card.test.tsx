// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ invite: vi.fn(), off: vi.fn(), refresh: vi.fn() }));
vi.mock('@/app/(manager)/tenants/actions', () => ({
  inviteTenantAction: mocks.invite,
  turnOffLoginAction: mocks.off,
}));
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
  signing: false,
};
const invited = { state: 'invited', email: 'alex@example.test', mail: mail('sent') } as const;
const active = { state: 'active', email: 'alex@example.test' } as const;
const show = (
  login: Partial<TenantLogin> = {},
  mode: 'live' | 'sandbox' | 'off' = 'live',
  paying = false,
) =>
  render(
    <ToastProvider>
      <LoginCard
        tenantId="tenant"
        name="Alex Wu"
        login={{ ...none, ...login }}
        mode={mode}
        setUp
        paying={paying}
        editHref="/tenants/tenant/edit"
      />
    </ToastProvider>,
  ).container.querySelector<HTMLElement>('#login')!;
const press = (name: string) => pressButton(name);
const buttons = () => screen.getAllByRole('button').map(({ textContent }) => textContent);
/** Which button stands out, if any does. */
const loud = () =>
  screen.getAllByRole('button').find((button) => button.classList.contains('btn-primary'))
    ?.textContent;
/** What it asks before it does something, once that button is pressed. */
async function asked(button: string) {
  await press(button);
  const dialog = await screen.findByRole<HTMLDialogElement>('dialog');
  return [
    dialog.querySelector('h2')!.textContent,
    dialog.querySelector('.dialog-description')!.textContent,
  ];
}

beforeEach(() => {
  browserParts();
  vi.clearAllMocks();
  mocks.invite.mockResolvedValue({ mail: mail('sent') });
  mocks.off.mockResolvedValue({ saved: true });
});
afterEach(cleanup);

describe('a tenant’s login', () => {
  it('is one press away', async () => {
    expect(show().textContent).toContain('No login');
    // There is nothing yet that could be turned off.
    expect(buttons()).toEqual(['Send invite']);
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
    expect(buttons()).toEqual(['Turn off login']);
    expect(loud()).toBeUndefined();
    expect(within(card).queryByRole('link')).toBeNull();
  });

  it('can be turned off, after a question that says what that means', async () => {
    const card = show(active);
    expect(await asked('Turn off login')).toEqual([
      'Turn off Alex’s login?',
      'Alex is signed out and can’t sign in any more.',
    ]);
    await press('Cancel');
    expect(mocks.off).not.toHaveBeenCalled();

    mocks.off.mockRejectedValueOnce(new Error('offline'));
    await asked('Turn off login');
    await pressButton('Turn off login', screen.getByRole('dialog'));
    expect(await screen.findByText('That did not work. Try again.')).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();
    await pressButton('Turn off login', screen.getByRole('dialog'));
    expect((await screen.findByText('Login turned off')).closest('.toast')).toBeTruthy();
    expect(mocks.off.mock.calls).toEqual([['tenant'], ['tenant']]);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    // The button goes with the login, so the card has the focus.
    await waitFor(() => expect(document.activeElement).toBe(card));
    cleanup();

    show({ ...active, signing: true }, 'live', true);
    expect((await asked('Turn off login'))[1]).toBe(
      'Alex is signed out and can’t sign in any more. Autopay stops too. ' +
        'The lease that waits for signatures has to be sent again.',
    );
  });

  it('is withdrawn before anybody has used it', async () => {
    // Nobody signs in with it yet, so no autopay stops with it.
    show({ ...invited, signing: true }, 'live', true);
    expect(buttons()).toEqual(['Send again', 'Withdraw invite']);
    expect(await asked('Withdraw invite')).toEqual([
      'Withdraw Alex’s invite?',
      'The link in the email stops working. ' +
        'The lease that waits for signatures has to be sent again.',
    ]);
    await pressButton('Withdraw invite', screen.getByRole('dialog'));
    expect(await screen.findByText('Invite withdrawn')).toBeTruthy();
    expect(mocks.off).toHaveBeenCalledExactlyOnceWith('tenant');
    cleanup();
    show({ ...invited, expired: true });
    expect(buttons()).toContain('Withdraw invite');
    cleanup();
    // Where no email can go out, the one that did still can be taken back.
    expect(show(invited, 'off').textContent).toContain('Email isn’t set up.');
    expect(buttons()).toEqual(['Withdraw invite']);
  });

  it('moves to a new email only when asked to', async () => {
    show({ state: 'active', email: 'old@example.test' });
    expect(buttons()).toEqual(['Invite alex@example.test', 'Turn off login']);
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
