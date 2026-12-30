// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  password: vi.fn<(data: FormData) => Promise<unknown>>(),
  ask: vi.fn<(data: FormData) => Promise<unknown>>(),
  confirm: vi.fn<(token: string, data: FormData) => Promise<unknown>>(),
  details: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/team',
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/app/(auth)/sign-out/actions', () => ({ signOutAction: vi.fn() }));
vi.mock('@/app/(manager)/own-details', () => ({ saveOwnDetailsAction: mocks.details }));
vi.mock('@/app/(manager)/own-login', () => ({
  changePasswordAction: mocks.password,
  askForEmailAction: mocks.ask,
  confirmEmailAction: mocks.confirm,
}));

import { ManagerShell } from '@/components/shell/ManagerShell';
import { PasswordInput } from '@/components/ui';
import type { SentCode } from '@/lib/auth/own-login';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const jordan = {
  ...{ name: 'Jordan Mills', email: 'jordan@old.example', initials: 'JM' },
  details: {
    ...{ name: 'Jordan Mills', phone: '(512) 555-0100' },
    ...{ company: 'Mills Homes', isCalled: true },
  },
};
const show = (over: object = {}) =>
  render(<ManagerShell user={{ ...jordan, ...over }}>content</ManagerShell>);
const menu = () => screen.getByRole('button', { name: 'Account menu · JM' });
const dialog = (name: string) => screen.getByRole('dialog', { name });
const gone = (name: string) => expect(screen.queryByRole('dialog', { name })).toBeNull();
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label, { exact: true });
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } });
/** What was sent the last time. */
const last = (mock: { mock: { calls: unknown[][] } }) =>
  Object.fromEntries(mock.mock.calls.at(-1)!.at(-1) as FormData);
const sent = (over: Partial<SentCode> = {}): { sent: SentCode } => ({
  sent: { token: 'token-1', email: 'jordan@new.example', signing: false, ...over },
});

function open(what?: 'email' | 'password', over: object = {}) {
  const view = show(over);
  fireEvent.click(menu());
  fireEvent.click(screen.getByRole('button', { name: /^Your details/ }));
  if (what) fireEvent.click(screen.getByRole('button', { name: `Change ${what}` }));
  return view;
}
/** The dialog that is on top has the button with the same name, too. */
const press = (name: string, title: string) => pressButton(name, dialog(title));

beforeEach(() => {
  browserParts();
  vi.resetAllMocks();
  window.history.replaceState(null, '', '/team');
});
afterEach(cleanup);

describe('what somebody signs in with', () => {
  it('stands in their details, the password without a word about it', () => {
    open(undefined, { role: 'HELPER', areas: ['REPAIRS'] });
    const own = within(dialog('Your details'));
    expect(own.getByText('jordan@old.example', { exact: false })).toBeTruthy();
    const change = own
      .getAllByRole('button', { name: /^Change / })
      .map(({ ariaLabel, textContent }) => [ariaLabel, textContent]);
    expect(change).toEqual([
      ['Change email', 'Change'],
      ['Change password', 'Change'],
    ]);
    expect(own.getByText('••••••••').getAttribute('aria-hidden')).toBe('true');
  });

  it('is found by a link, which opens it again and again', async () => {
    window.history.replaceState(null, '', '/team?page=2#your-details');
    show();
    await waitFor(() => expect(dialog('Your details')).toBeTruthy());
    fireEvent.click(within(dialog('Your details')).getByRole('button', { name: 'Cancel' }));
    gone('Your details');
    expect(window.location.href).toMatch(/\/team\?page=2$/);
    window.location.hash = '#your-details';
    await waitFor(() => expect(dialog('Your details')).toBeTruthy());
  });

  it('leaves another place in the address alone', () => {
    window.history.replaceState(null, '', '/team?page=2#people');
    open();
    fireEvent.click(within(dialog('Your details')).getByRole('button', { name: 'Cancel' }));
    expect(window.location.href).toMatch(/\/team\?page=2#people$/);
  });
});

describe('a new password', () => {
  it('needs the one they have, and signs other devices out', async () => {
    open('password');
    const [current, chosen] = [field('Current password'), field('New password')];
    expect([current.type, current.autocomplete]).toEqual(['password', 'current-password']);
    expect([chosen.type, chosen.autocomplete]).toEqual(['password', 'new-password']);
    expect(chosen.getAttribute('aria-describedby')).toBeTruthy();
    expect(dialog('Change password').textContent).toContain('At least 12 characters');
    expect(dialog('Change password').textContent).not.toContain('all your accounts');
    // Which login it is about, for whatever keeps their passwords.
    const user = dialog('Change password').querySelector<HTMLInputElement>('[name=username]')!;
    expect([user.value, user.hidden, user.autocomplete]).toEqual([
      'jordan@old.example',
      true,
      'username',
    ]);

    type('Current password', 'a guess');
    type('New password', 'short');
    mocks.password.mockResolvedValueOnce({
      problems: { current: 'That isn’t your password.', chosen: 'Use at least 12 characters.' },
    });
    await press('Change password', 'Change password');
    expect(await screen.findByText('That isn’t your password.')).toBeTruthy();
    expect(screen.getByText('Use at least 12 characters.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(current));
    expect([current.value, chosen.value]).toEqual(['a guess', 'short']);

    mocks.password.mockRejectedValueOnce(new Error('offline'));
    await press('Change password', 'Change password');
    expect(await screen.findByText('The password could not be saved. Try again.')).toBeTruthy();

    type('Current password', 'the old one');
    type('New password', 'a new long one');
    mocks.password.mockResolvedValueOnce({ saved: true });
    await press('Change password', 'Change password');
    expect(await screen.findByText('Password changed. Other devices are signed out.')).toBeTruthy();
    expect(last(mocks.password)).toMatchObject({
      current: 'the old one',
      chosen: 'a new long one',
    });
    gone('Change password');
    gone('Your details');
    await waitFor(() => expect(document.activeElement).toBe(menu()));
  });

  it('can be looked at while it is typed', () => {
    open('password');
    const box = within(field('New password').closest('span')!);
    const button = box.getByRole('button', { name: 'Show characters' });
    expect(button.textContent).toBe('Show');
    fireEvent.click(button);
    expect([field('New password').type, field('Current password').type]).toEqual([
      'text',
      'password',
    ]);
    fireEvent.click(box.getByRole('button', { name: 'Hide characters' }));
    expect(field('New password').type).toBe('password');
    expect(button.getAttribute('aria-controls')).toBe(field('New password').id);
    expect(mocks.password).not.toHaveBeenCalled();
    render(<PasswordInput id="secret" />);
    const buttons = screen.getAllByRole('button', { name: 'Show characters' });
    expect(buttons.at(-1)!.getAttribute('aria-controls')).toBe('secret');
  });

  it('says so when it counts for more than this account', () => {
    open('password', { several: true });
    expect(dialog('Change password').textContent).toContain('It counts for all your accounts.');
  });

  it('leaves what else was typed where it is', async () => {
    open();
    type('Name', 'Jordan P. Mills');
    fireEvent.click(screen.getByRole('button', { name: 'Change password' }));
    mocks.password.mockResolvedValueOnce({ saved: true });
    await press('Change password', 'Change password');
    await screen.findByText('Password changed. Other devices are signed out.');
    gone('Change password');
    expect(within(dialog('Your details')).getByDisplayValue('Jordan P. Mills')).toBeTruthy();
    expect(mocks.details).not.toHaveBeenCalled();
  });

  it('is dropped with one press, and their details stay', () => {
    open('password');
    fireEvent.click(within(dialog('Change password')).getByRole('button', { name: 'Cancel' }));
    gone('Change password');
    expect(dialog('Your details')).toBeTruthy();
    expect(mocks.password).not.toHaveBeenCalled();
  });
});

describe('a new email', () => {
  const askFor = async (answer: object) => {
    type('New email', 'jordan@new.example');
    type('Your password', 'the old one');
    mocks.ask.mockResolvedValueOnce(answer);
    await press('Continue', 'Change email');
  };

  it('takes the password, and then the code that was sent there', async () => {
    open('email');
    expect(field('New email').type).toBe('email');
    expect(field('Your password').type).toBe('password');
    expect(dialog('Change email').textContent).not.toContain('Your other accounts');
    mocks.ask.mockResolvedValueOnce({
      problems: { email: 'Enter your new email.', password: 'Enter your password.' },
    });
    await press('Continue', 'Change email');
    expect(await screen.findByText('Enter your new email.')).toBeTruthy();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field('New email')));

    await askFor(sent());
    await waitFor(() => expect(document.activeElement).toBe(field('Code')));
    expect(last(mocks.ask)).toEqual({ email: 'jordan@new.example', password: 'the old one' });
    const box = field('Code');
    expect([box.inputMode, box.autocomplete]).toEqual(['numeric', 'one-time-code']);
    const said = () => dialog('Change email').textContent;
    expect(said()).toContain('Sent to jordan@new.example');
    // What was wrong with the email isn't any more.
    expect(screen.queryByRole('alert')).toBeNull();
    expect(said()).not.toMatch(/Sandbox|signatures/);

    mocks.confirm.mockResolvedValueOnce({ problems: { code: 'That isn’t the code.' } });
    type('Code', '111111');
    await press('Change email', 'Change email');
    expect(await screen.findByText('That isn’t the code.')).toBeTruthy();
    expect(mocks.confirm).toHaveBeenLastCalledWith('token-1', expect.any(FormData));
    expect(last(mocks.confirm)).toEqual({ code: '111111' });

    mocks.confirm.mockResolvedValueOnce({ saved: { email: 'jordan@new.example' } });
    type('Code', '123 456');
    await press('Change email', 'Change email');
    expect(await screen.findByText('Email changed. Other devices are signed out.')).toBeTruthy();
    expect(last(mocks.confirm)).toEqual({ code: '123 456' });
    gone('Change email');
    gone('Your details');
    await waitFor(() => expect(document.activeElement).toBe(menu()));
  });

  it('gets another code for what was typed before', async () => {
    open('email');
    await askFor(sent());
    await waitFor(() => expect(field('Code')).toBeTruthy());
    mocks.confirm.mockResolvedValueOnce({ problems: { code: 'That isn’t the code.' } });
    type('Code', '111111');
    await press('Change email', 'Change email');
    await screen.findByText('That isn’t the code.');

    mocks.ask.mockResolvedValueOnce({ problems: { email: 'Just sent. Try again in a minute.' } });
    await press('Send again', 'Change email');
    expect((await screen.findByRole('alert')).textContent).toContain(
      'Just sent. Try again in a minute.',
    );
    // The answer to the code before is about that one.
    expect(screen.queryByText('That isn’t the code.')).toBeNull();
    expect(field('Code').value).toBe('111111');
    // And the other way round.
    mocks.confirm.mockResolvedValueOnce({ problems: { code: 'That isn’t the code.' } });
    await press('Change email', 'Change email');
    await screen.findByText('That isn’t the code.');
    expect(screen.queryByText('Just sent. Try again in a minute.')).toBeNull();

    mocks.ask.mockResolvedValueOnce(sent({ token: 'token-2' }));
    await press('Send again', 'Change email');
    await screen.findByText('Sent again to jordan@new.example');
    expect(last(mocks.ask)).toEqual({ email: 'jordan@new.example', password: 'the old one' });
    expect(screen.queryByText('Just sent. Try again in a minute.')).toBeNull();
    // Another code goes into an empty field.
    await waitFor(() => expect(document.activeElement).toBe(field('Code')));
    expect(field('Code').value).toBe('');
    mocks.confirm.mockResolvedValueOnce({ problems: {}, message: 'Reload the page.' });
    type('Code', '222222');
    await press('Change email', 'Change email');
    expect(await screen.findByText('Reload the page.')).toBeTruthy();
    expect(mocks.confirm).toHaveBeenLastCalledWith('token-2', expect.any(FormData));
  });

  it('does one thing at a time', async () => {
    open('email');
    const buttons = () =>
      within(dialog('Change email'))
        .getAllByRole<HTMLButtonElement>('button')
        .filter(({ ariaLabel, textContent }) => !ariaLabel && textContent !== 'Cancel')
        .map(({ disabled, textContent }) => [textContent, disabled]);
    const [asking, again, checking] = [1, 2, 3].map(() => Promise.withResolvers<unknown>());
    await askFor(asking!.promise);
    await waitFor(() => expect(buttons()).toEqual([['One moment…', true]]));
    asking!.resolve(sent());
    await waitFor(() =>
      expect(buttons()).toEqual([
        ['Send again', false],
        ['Use another email', false],
        ['Change email', false],
      ]),
    );
    const wait = (words: string) =>
      waitFor(() =>
        expect(buttons()).toEqual([
          ['Send again', true],
          ['Use another email', true],
          [words, true],
        ]),
      );
    mocks.ask.mockReturnValueOnce(again!.promise);
    await press('Send again', 'Change email');
    await wait('One moment…');
    again!.resolve(sent());
    await screen.findByText('Sent again to jordan@new.example');
    mocks.confirm.mockReturnValueOnce(checking!.promise);
    await press('Change email', 'Change email');
    await wait('Saving…');
    checking!.resolve({ saved: { email: 'jordan@new.example' } });
    await screen.findByText('Email changed. Other devices are signed out.');
  });

  it('can still be another one', async () => {
    open('email');
    await askFor(sent());
    await waitFor(() => expect(field('Code')).toBeTruthy());
    mocks.confirm.mockResolvedValueOnce({ problems: { code: 'That isn’t the code.' } });
    await press('Change email', 'Change email');
    await screen.findByText('That isn’t the code.');
    mocks.confirm.mockResolvedValueOnce({ problems: {}, message: 'Reload the page.' });
    await press('Change email', 'Change email');
    await screen.findByText('Reload the page.');
    mocks.ask.mockResolvedValueOnce({ problems: { email: 'Just sent. Try again in a minute.' } });
    await press('Send again', 'Change email');
    await screen.findByText('Just sent. Try again in a minute.');
    await press('Use another email', 'Change email');
    await waitFor(() => expect(document.activeElement).toBe(field('New email')));
    expect(screen.queryByRole('alert')).toBeNull();
    expect([field('New email').value, field('Your password').value]).toEqual([
      'jordan@new.example',
      'the old one',
    ]);
    type('New email', 'jordan@third.example');
    mocks.ask.mockResolvedValueOnce(sent({ email: 'jordan@third.example' }));
    await press('Continue', 'Change email');
    // The first one that went there.
    expect(await screen.findByText('Sent to jordan@third.example')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(last(mocks.ask)).toEqual({ email: 'jordan@third.example', password: 'the old one' });
  });

  it('shows the code where nothing is really sent, and what has to be signed again', async () => {
    open('email', { several: true });
    expect(dialog('Change email').textContent).toContain(
      'Your other accounts keep jordan@old.example.',
    );
    await askFor(sent({ code: '042042', signing: true }));
    expect(
      await screen.findByText('Sandbox: not sent to jordan@new.example. The code is 042042.'),
    ).toBeTruthy();
    expect(screen.getByText('Leases waiting for signatures have to be sent again.')).toBeTruthy();
  });

  it.each([
    [false, 'Email changed. Other devices are signed out.'],
    [true, 'Email changed. Leases waiting for signatures have to be sent again.'],
  ])('is changed at once where no emails go out (leases waiting: %s)', async (signing, words) => {
    open('email');
    await askFor({ saved: { email: 'jordan@new.example', signing } });
    expect(await screen.findByText(words)).toBeTruthy();
    gone('Change email');
    gone('Your details');
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
});
