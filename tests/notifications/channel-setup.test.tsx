// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const test = vi.hoisted(() => vi.fn());
vi.mock('@/app/(manager)/integrations/actions', () => ({ testEmailAction: test }));
import { ChannelSetup } from '@/components/notifications/ChannelSetup';
import { errorMessage, type ChannelState } from '@/components/notifications/model';
import type { MailChannel } from '@/lib/mail/channel';

const state = (mode: ChannelState['mode'], code?: string): ChannelState => ({
  mode,
  message: code ? errorMessage(code) : '',
  code,
});
const missing = state('unavailable', 'TRANSPORT_UNCONFIGURED');
const open = (mode: 'live' | 'sandbox'): MailChannel => ({
  mode,
  origin: 'https://rentals.example',
  transport: { name: mode, send: vi.fn() },
});
const off: MailChannel = { mode: 'off', reason: 'Email isn’t set up.' };
const show = (EMAIL: ChannelState, mail: MailChannel, SMS = missing, automatic = 0) => {
  render(<ChannelSetup channels={{ EMAIL, SMS }} mail={mail} automatic={automatic} />);
  return screen.getAllByRole('listitem').map((item) => item.textContent);
};
const press = () => userEvent.click(screen.getByRole('button', { name: 'Send test email' }));
const mail = { state: 'sent', at: '2026-12-22T12:00:00.000Z', id: 'mail-1' };

beforeEach(() => void vi.clearAllMocks());
afterEach(cleanup);

describe('email and texts on Integrations', () => {
  it('says how each of them leaves', () => {
    const [email, sms] = show(missing, off);
    expect(email).toBe('Email · SMTPNot set up');
    expect(sms).toBe('Text message · Twilio SMSNot set up');
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    expect(show(state('live'), open('live'), state('live'))[0]).toContain('Live');
    cleanup();
    expect(show(state('sandbox'), open('sandbox'))[0]).toContain('Sandbox · not delivered');
  });

  it('leads to the emails that go out by themselves', () => {
    expect(show(state('live'), open('live'))[2]).toContain('Automatic emails · off');
    expect(screen.getByRole('link', { name: 'Choose automatic emails' }).getAttribute('href')).toBe(
      '/notifications/automatic',
    );
    cleanup();
    expect(show(state('live'), open('live'), missing, 3)[2]).toContain('Automatic emails · 3 on');
  });

  it('points out a setup that is half done or contradicts itself', () => {
    const [email] = show(state('live'), off);
    expect(email).toContain('until ROCKETRENTAL_APP_URL is set');
    expect(screen.queryByRole('button')).toBeNull();
    cleanup();
    const blocked = state('unavailable', 'SANDBOX_LIVE_PROVIDER_BLOCKED');
    expect(show(state('sandbox'), open('sandbox'), blocked)[1]).toContain(blocked.message);
  });

  it('sends the manager an email and says what became of it', async () => {
    show(state('live'), open('live'));
    test.mockResolvedValueOnce({ mail, to: 'jordan@example.test' });
    await press();
    expect((await screen.findByText('Sent to jordan@example.test')).getAttribute('role')).toBe(
      'status',
    );
    const problem = 'The mail server refused the user name or password.';
    test.mockResolvedValueOnce({
      mail: { ...mail, state: 'failed', problem },
      to: 'jordan@example.test',
    });
    await press();
    await screen.findByText(`The email to jordan@example.test failed. ${problem}`);
    test.mockResolvedValueOnce({ message: 'Just sent. Try again in a minute.' });
    await press();
    await screen.findByText('Just sent. Try again in a minute.');
    test.mockRejectedValueOnce(new Error('offline'));
    await press();
    await screen.findByText('The email could not be sent. Try again.');
  });

  it('shows the email a sandbox kept', async () => {
    show(state('sandbox'), open('sandbox'));
    test.mockResolvedValueOnce({ mail: { ...mail, state: 'kept' }, to: 'jordan@example.test' });
    await press();
    expect((await screen.findByRole('link', { name: /View email/ })).getAttribute('href')).toBe(
      '/sandbox/mail/mail-1',
    );
  });
});
