// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  set: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/app/(manager)/notifications/automatic/actions', () => ({ setNoticeAction: mocks.set }));
vi.mock('@/components/ui/Toast', () => ({ useToast: () => mocks.toast }));
import { AutomaticEmails } from '@/components/notifications/AutomaticEmails';
import type { SentNotice } from '@/lib/notifications/history';
import { noticeSamples } from '@/lib/notifications/samples';
import { company } from '../support/company';

const harbor = company();

const sent = (over: Partial<SentNotice> & { state?: SentNotice['mail']['state'] } = {}) => {
  const { state = 'sent', ...rest } = over;
  return {
    kind: 'RENT_DUE',
    subject: 'Rent for Maple Court is due January 1',
    recipient: 'alex@example.test',
    tenant: { id: 'alex', name: 'Alex Rivera' },
    mail: { state, at: '2026-12-29T16:00:00.000Z', id: `mail-${state}` },
    ...rest,
  } satisfies SentNotice;
};
const show = (over: Partial<Parameters<typeof AutomaticEmails>[0]> = {}) =>
  render(
    <AutomaticEmails
      on={['RENT_DUE']}
      samples={noticeSamples(harbor, false, new Date('2026-12-22T12:00:00Z'))}
      mode="live"
      sent={[]}
      {...over}
    />,
  );
const switches = () => screen.getAllByRole('switch') as HTMLButtonElement[];
const checked = () => switches().map((item) => item.getAttribute('aria-checked') === 'true');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.set.mockResolvedValue({});
  const modal = HTMLDialogElement.prototype;
  modal.showModal ??= function () {
    this.open = true;
  };
  modal.close ??= function () {
    this.open = false;
  };
});
afterEach(cleanup);

describe('the emails that go out by themselves', () => {
  it('says when each of them goes out and whether it does', () => {
    show();
    const list = screen.getByRole('list', { name: 'Automatic emails' });
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([
      'Rent due · 3 days beforePreview',
      'Rent late · after the grace periodPreview',
      'Repair updates · when the status changesPreview',
      'Lease ending · 30 days beforePreview',
    ]);
    expect(checked()).toEqual([true, false, false, false]);
    expect(screen.getByText('No emails yet')).toBeTruthy();
    expect(screen.queryByText(/sandbox/i)).toBeNull();
  });

  it('turns one on or off and says so', async () => {
    show();
    await userEvent.click(screen.getByRole('switch', { name: 'Rent late' }));
    expect(mocks.set).toHaveBeenLastCalledWith('RENT_LATE', true);
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Rent late is on');
    await userEvent.click(screen.getByRole('switch', { name: 'Rent due' }));
    expect(mocks.set).toHaveBeenLastCalledWith('RENT_DUE', false);
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Rent due is off');
  });

  it('turns back and says why when it was not saved', async () => {
    show();
    mocks.set.mockResolvedValueOnce({ problem: 'Email isn’t set up.' });
    await userEvent.click(screen.getByRole('switch', { name: 'Rent late' }));
    expect(mocks.toast.error).toHaveBeenLastCalledWith('Email isn’t set up.');
    mocks.set.mockRejectedValueOnce(new Error('offline'));
    await userEvent.click(screen.getByRole('switch', { name: 'Rent late' }));
    expect(mocks.toast.error).toHaveBeenLastCalledWith('That was not saved. Try again.');
    await waitFor(() => expect(checked()).toEqual([true, false, false, false]));
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });

  it('can only be turned off while email isn’t set up', () => {
    show({ mode: 'off', problem: 'Email isn’t set up.' });
    expect(switches().map(({ disabled }) => disabled)).toEqual([false, true, true, true]);
    expect(screen.getByRole('link', { name: 'Set up email' }).getAttribute('href')).toBe(
      '/integrations#payment-reminders',
    );
  });

  it('shows an example that cannot run or open anything', async () => {
    show();
    await userEvent.click(screen.getByRole('button', { name: 'Preview lease ending' }));
    const frame = screen.getByTitle('Example of lease ending') as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.srcdoc).toContain('Your lease ends December 31');
    expect(frame.srcdoc).toContain('Harbor Homes');
    await userEvent.click(screen.getByRole('button', { name: /close/i }));
    expect(screen.queryByTitle('Example of lease ending')).toBeNull();
  });

  it('names the late fee in the examples where one is added automatically', () => {
    const now = new Date('2026-12-22T12:00:00Z');
    const [without, withFees] = [false, true].map((on) => noticeSamples(harbor, on, now));
    expect(without.RENT_DUE + without.RENT_LATE).not.toMatch(/fee/i);
    expect(withFees.RENT_DUE).toContain('$75 after January 6, 2027');
    expect(withFees.RENT_LATE).toContain('$1,925 is unpaid, including the late fee of $75.');
  });

  it('lists what became of the ones that were sent', () => {
    show({
      sent: [
        sent(),
        sent({
          state: 'failed',
          mail: {
            state: 'failed',
            at: '2026-12-29T16:00:00.000Z',
            id: 'failed',
            problem: 'The mail server refused the address.',
          },
        }),
        sent({ state: 'unsure', tenant: null }),
      ],
    });
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByRole('link', { name: 'Alex Rivera' }).getAttribute('href')).toBe(
      '/tenants/alex',
    );
    expect(rows[0].textContent).toContain('Sent');
    expect(rows[1].textContent).toContain('The mail server refused the address.');
    expect(rows[1].textContent).toMatch(/Failed$/);
    // Nobody has that address any more.
    expect(within(rows[2]).getByRole('rowheader').textContent).toContain('alex@example.test');
    expect(rows[2].textContent).toContain('Unconfirmed');
  });

  it('lets a sandbox look at the email instead', () => {
    show({ mode: 'sandbox', sent: [sent({ state: 'kept' })] });
    expect(screen.getByText('Sandbox · not delivered')).toBeTruthy();
    expect(
      screen.getByRole('link', { name: 'View email to Alex Rivera' }).getAttribute('href'),
    ).toBe('/sandbox/mail/mail-kept');
  });
});
