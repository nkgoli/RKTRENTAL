// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  after: vi.fn(),
  ask: vi.fn(),
  send: vi.fn(),
  read: vi.fn(),
  create: vi.fn(),
  session: vi.fn(),
  signIn: vi.fn(),
  redirect: vi.fn((href: string): never => {
    throw new Error(`redirect:${href}`);
  }),
}));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('next/server', () => ({ after: mocks.after }));
vi.mock('next/headers', () => ({ headers: async () => new Headers({ 'x-real-ip': 'test-ip' }) }));
vi.mock('@/lib/auth/server-session', () => ({
  getSession: mocks.session,
  startSession: mocks.signIn,
}));
vi.mock('@/lib/auth/sign-up', async (original) => ({
  ...(await original<typeof import('@/lib/auth/sign-up')>()),
  askForAccount: mocks.ask,
  sendSignUp: mocks.send,
  readSignUp: mocks.read,
  createAccount: mocks.create,
}));
import { signUpAction } from '@/app/(auth)/sign-up/actions';
import { createAccountAction } from '@/app/(auth)/sign-up/[token]/actions';
import FinishSignUpPage from '@/app/(auth)/sign-up/[token]/page';
import SignUpPage from '@/app/(auth)/sign-up/page';
import { legalPages, signUpMode } from '@/lib/auth/sign-up';
import { haveAccountMail, signUpMail } from '@/lib/mail/messages';
import { mailText } from '@/lib/mail/layout';

const live = {
  ROCKETRENTAL_SIGN_UP: 'open',
  REMINDERS_LIVE_ENABLED: 'true',
  ROCKETRENTAL_APP_URL: 'https://rentals.example',
  ROCKETRENTAL_SMTP_HOST: 'mail.example',
  ROCKETRENTAL_SMTP_PORT: '587',
  ROCKETRENTAL_SMTP_USER: 'app',
  ROCKETRENTAL_SMTP_PASSWORD: 'not-a-real-one',
  ROCKETRENTAL_SMTP_FROM: 'rent@rentals.example',
};
const goLive = () => {
  vi.stubEnv('ROCKETRENTAL_SANDBOX', 'false');
  for (const [name, value] of Object.entries(live)) vi.stubEnv(name, value);
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('ROCKETRENTAL_SANDBOX', 'true');
  mocks.session.mockResolvedValue(null);
  mocks.ask.mockResolvedValue('secret-token');
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

const fill = async (name: string, email: string, company = '') => {
  await userEvent.type(screen.getByLabelText('Name'), name);
  await userEvent.type(screen.getByLabelText('Email address'), email);
  if (company) await userEvent.type(screen.getByLabelText(/^Company/), company);
};
const go = () => userEvent.click(screen.getByRole('button', { name: 'Continue' }));

describe('whether anybody can sign up', () => {
  it('is up to whoever runs it, and email has to work in live use', () => {
    expect(signUpMode({ ROCKETRENTAL_SANDBOX: 'true' })).toBe('sandbox');
    expect(signUpMode({ ROCKETRENTAL_SANDBOX: 'true', ROCKETRENTAL_SIGN_UP: 'closed' })).toBe(
      'off',
    );
    expect(signUpMode({})).toBe('off');
    expect(signUpMode(live)).toBe('live');
    for (const missing of Object.keys(live))
      expect(signUpMode({ ...live, [missing]: undefined }), missing).toBe('off');
    expect(signUpMode({ ...live, ROCKETRENTAL_SIGN_UP: 'closed' })).toBe('off');
  });

  it('leads to signing in where nobody can', async () => {
    vi.stubEnv('ROCKETRENTAL_SIGN_UP', 'closed');
    await expect(SignUpPage()).rejects.toThrow('redirect:/sign-in');
    const form = new FormData();
    form.set('name', 'Erin Oakes');
    form.set('email', 'erin@example.test');
    const before = { name: '', email: '', company: '', attempt: 0 };
    expect((await signUpAction(before, form)).error).toMatch(/can’t be created right now/);
    expect(mocks.ask).not.toHaveBeenCalled();
  });

  it('leads a landlord who is signed in to their own pages', async () => {
    mocks.session.mockResolvedValue({ role: 'MANAGER' });
    await expect(SignUpPage()).rejects.toThrow('redirect:/dashboard');
  });
});

describe('asking for an account', () => {
  it('says what is missing before anything is sent, and keeps what was typed', async () => {
    render(await SignUpPage());
    await go();
    expect(screen.getByText('Enter your name.')).toBeTruthy();
    expect(screen.getByText('Enter your email address.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByLabelText('Name'));
    await fill('Erin Oakes', 'erin@');
    await go();
    expect(screen.getByText('Enter a valid email address.')).toBeTruthy();
    expect(screen.queryByText('Enter your name.')).toBeNull();
    expect(document.activeElement).toBe(screen.getByLabelText('Email address'));
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'Erin Oakes');
    expect(mocks.ask).not.toHaveBeenCalled();
  });

  it('shows the email in a sandbox, which sends none', async () => {
    render(await SignUpPage());
    await fill(' Erin  Oakes ', 'erin@example.test', 'Oakes Homes');
    await go();
    await screen.findByRole('heading', { name: 'Check your inbox' });
    expect(mocks.ask).toHaveBeenCalledWith(
      { name: 'Erin Oakes', email: 'erin@example.test', company: 'Oakes Homes' },
      { paced: false },
    );
    expect(screen.getByRole('link', { name: 'View email' }).getAttribute('href')).toBe(
      '/sign-up/secret-token/email',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Try another email' }));
    expect(screen.getByLabelText('Name')).toHaveProperty('value', 'Erin Oakes');
    expect(screen.getByLabelText('Email address')).toHaveProperty('value', 'erin@example.test');
  });

  it('answers in live use before it looks for an account, and never says what it found', async () => {
    goLive();
    render(await SignUpPage());
    await fill('Erin Oakes', 'live@example.test');
    await go();
    await screen.findByRole('heading', { name: 'Check your inbox' });
    expect(screen.queryByRole('link', { name: 'View email' })).toBeNull();
    expect(screen.queryByText(/Sandbox/)).toBeNull();
    expect(mocks.send).not.toHaveBeenCalled();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.send.mockRejectedValue(new Error('live@example.test'));
    await mocks.after.mock.calls[0]![0]();
    expect(mocks.send).toHaveBeenCalledWith({
      name: 'Erin Oakes',
      email: 'live@example.test',
      company: '',
    });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('live@example.test');
    warn.mockRestore();
  });

  it('stops emailing somebody who asks over and over, with the same answer', async () => {
    goLive();
    const form = new FormData();
    form.set('name', 'Erin Oakes');
    form.set('email', 'again@example.test');
    const before = { name: '', email: '', company: '', attempt: 0 };
    const answers = [];
    for (let time = 0; time < 7; time++) answers.push(await signUpAction(before, form));
    expect(new Set(answers.map((answer) => JSON.stringify(answer))).size).toBe(1);
    expect(mocks.after.mock.calls.length).toBeLessThan(7);
  });

  it('shows the terms and the privacy policy once there are any', async () => {
    render(await SignUpPage());
    expect(screen.queryByText(/By continuing/)).toBeNull();
    cleanup();
    vi.stubEnv('ROCKETRENTAL_TERMS_URL', 'https://rentals.example/terms');
    vi.stubEnv('ROCKETRENTAL_PRIVACY_URL', 'https://rentals.example/privacy');
    render(await SignUpPage());
    expect(screen.getByText(/By continuing/).textContent).toBe(
      'By continuing you accept the terms of use and the privacy policy.',
    );
    expect(screen.getByRole('link', { name: 'terms of use' }).getAttribute('href')).toBe(
      'https://rentals.example/terms',
    );
    expect(legalPages({ ROCKETRENTAL_TERMS_URL: 'javascript:alert(1)' })).toEqual({
      terms: undefined,
      privacy: undefined,
    });
  });
});

describe('the email', () => {
  it('repeats nothing that was typed, and keeps the link out of what is stored', () => {
    const url = 'https://rentals.example/sign-up/secret-token';
    const text = mailText(signUpMail({ url }));
    expect(text).toMatch(/^Hello,\n\n/);
    expect(text).toContain(`Continue:\n${url}`);
    expect(mailText(signUpMail({ url }), { keepLink: false })).not.toContain('secret-token');
    expect(mailText(haveAccountMail({ url: 'https://rentals.example/sign-in' }))).toContain(
      'Sign in:\nhttps://rentals.example/sign-in',
    );
  });
});

describe('the page the link opens', () => {
  const show = async () =>
    render(await FinishSignUpPage({ params: Promise.resolve({ token: 'secret-token' }) }));
  const asked = { id: '1', email: 'erin@example.test', name: 'Erin Oakes', company: null };

  it('asks for a password and goes on to the first page', async () => {
    mocks.read.mockResolvedValue({ ...asked, known: false });
    const identity = { subjectId: 'erin', role: 'MANAGER' };
    mocks.create.mockResolvedValue(identity);
    await show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Welcome, Erin Oakes');
    expect(screen.getByLabelText('Email')).toHaveProperty('value', 'erin@example.test');
    expect(screen.getByRole('button', { name: 'Create account' })).toBeTruthy();
    const form = new FormData();
    form.set('token', 'secret-token');
    form.set('password', 'long enough secret');
    await expect(createAccountAction({ attempt: 0 }, form)).rejects.toThrow('redirect:/dashboard');
    expect(mocks.create).toHaveBeenCalledWith('secret-token', 'long enough secret');
    expect(mocks.signIn).toHaveBeenCalledWith(identity);
  });

  it('asks whoever rents a home for the password they have', async () => {
    mocks.read.mockResolvedValue({ ...asked, known: true });
    await show();
    expect(screen.getByLabelText('Your password')).toHaveProperty(
      'autocomplete',
      'current-password',
    );
  });

  it('starts again when the link has died', async () => {
    mocks.read.mockResolvedValue(null);
    await show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('This link no longer works');
    expect(screen.getByRole('link', { name: 'Start again' }).getAttribute('href')).toBe('/sign-up');
    cleanup();
    // Or once it was used, while the page was open.
    mocks.read.mockResolvedValue({ ...asked, known: false });
    mocks.create.mockResolvedValue(null);
    await show();
    await userEvent.type(screen.getByLabelText('Choose a password'), 'long enough secret');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/no longer works/));
    expect(screen.getByRole('link', { name: 'Start again' }).getAttribute('href')).toBe('/sign-up');
  });
});
