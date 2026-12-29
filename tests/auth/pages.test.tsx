import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const getSession = vi.fn();
const redirect = vi.fn();
const recoveryUser = vi.fn();

vi.mock('@/lib/auth/server-session', () => ({ getSession: () => getSession() }));
vi.mock('@/lib/auth/recovery', () => ({ recoveryUser: (token: string) => recoveryUser(token) }));
vi.mock('next/navigation', () => ({ redirect: (href: string) => redirect(href) }));
vi.mock('@/app/(auth)/sign-in/actions', () => ({ signInAction: vi.fn() }));
vi.mock('@/app/(auth)/sign-out/actions', () => ({ signOutAction: vi.fn() }));
vi.mock('@/app/(auth)/recover/actions', () => ({
  requestRecoveryAction: vi.fn(),
  resetPasswordAction: vi.fn(),
}));

import SignInPage from '@/app/(auth)/sign-in/page';
import SignOutPage from '@/app/(auth)/sign-out/page';
import RecoverPage from '@/app/(auth)/recover/page';
import ResetPasswordPage from '@/app/(auth)/recover/[token]/page';
import NotFound from '@/app/not-found';

beforeEach(() => {
  getSession.mockReset();
  redirect.mockReset();
  return () => vi.unstubAllEnvs();
});

it('leads new landlords to an account of their own where that is possible', async () => {
  getSession.mockResolvedValue(null);
  const signIn = async () =>
    renderToStaticMarkup(await SignInPage({ searchParams: Promise.resolve({}) }));
  vi.stubEnv('ROCKETRENTAL_SANDBOX', 'true');
  expect(await signIn()).toContain('New landlord? <a href="/sign-up">Create an account</a>');
  vi.stubEnv('ROCKETRENTAL_SIGN_UP', 'closed');
  const closed = await signIn();
  expect(closed).toContain('Need an account? Ask your property manager.');
  expect(closed).not.toContain('/sign-up');
});

it('keeps the credential error and safe next destination on the sign-in page', async () => {
  getSession.mockResolvedValue(null);
  const html = renderToStaticMarkup(
    await SignInPage({
      searchParams: Promise.resolve({ error: 'invalid', next: '/lease' }),
    }),
  );
  expect(html).toContain('role="alert"');
  expect(html).toContain('Email or password was not recognized');
  expect(html).toContain('name="next" value="/lease"');
  expect(html).toContain('Welcome back');
  expect(html).not.toContain('Sign in to manage your rental account.');
});

it('shows signed-out feedback above the sign-in form', async () => {
  getSession.mockResolvedValue(null);
  const html = renderToStaticMarkup(
    await SignInPage({ searchParams: Promise.resolve({ loggedOut: '1' }) }),
  );
  expect(html).toContain('role="status"');
  expect(html).toContain('You have been signed out.');
});

it('redirects an existing session to its role home', async () => {
  getSession.mockResolvedValue({ name: 'Jordan Mills', role: 'MANAGER' });
  await SignInPage({ searchParams: Promise.resolve({}) });
  expect(redirect).toHaveBeenCalledWith('/dashboard');
});

it('shows the signed-in identity and both sign-out actions', async () => {
  getSession.mockResolvedValue({ name: 'Alex Rivera', role: 'TENANT' });
  const html = renderToStaticMarkup(await SignOutPage());
  expect(html).toContain('You are signed in as Alex Rivera.');
  expect(html).toContain('Sign out of RocketRental');
  expect(html).toContain('href="/home"');
  expect(html).toContain('Stay signed in');
});

it('offers sign-in when the visitor is already signed out', async () => {
  getSession.mockResolvedValue(null);
  const html = renderToStaticMarkup(await SignOutPage());
  expect(html).toContain('You are already signed out.');
  expect(html).toContain('href="/sign-in"');
  expect(html).toContain('Go to sign in');
});

it('offers the email recovery form and a return to sign-in', () => {
  const html = renderToStaticMarkup(<RecoverPage />);
  expect(html).toContain('Reset your password');
  expect(html).toContain('Send reset link');
  expect(html).toContain('autoComplete="email"');
  expect(html).toContain('href="/sign-in"');
  expect(html).toContain('<form');
});

it('says what a link does before it does it', async () => {
  const page = async () =>
    renderToStaticMarkup(
      await ResetPasswordPage({ params: Promise.resolve({ token: 'the-link' }) }),
    );
  recoveryUser.mockResolvedValueOnce({ id: 'jordan', email: 'jordan@example.com' });
  const reset = await page();
  expect(recoveryUser).toHaveBeenCalledWith('the-link');
  expect(reset).toContain('>Choose a new password</h1>');
  expect(reset).toContain('Changing it signs you out on all devices.');
  expect(reset).toContain('name="token" value="the-link"');
  expect(reset).toContain('>Change password</button>');
  expect(reset).toContain('href="/recover">Request a new reset link</a>');

  recoveryUser.mockResolvedValueOnce({ email: 'thief@example.com', back: 'jordan@example.com' });
  const back = await page();
  expect(back).toContain('>Take back your email</h1>');
  expect(back).toContain('You sign in with jordan@example.com again, and with a new password.');
  expect(back).toContain('name="token" value="the-link"');
  expect(back).toContain('>Take back email</button>');
  // A new link would go to an email that isn't theirs any more.
  expect(back).not.toContain('href="/recover"');
  expect(back).not.toContain('thief');

  recoveryUser.mockResolvedValueOnce(null);
  const old = await page();
  expect(old).toContain('>Link expired</h1>');
  expect(old).not.toContain('<form');
});

it.each([
  [null, '/sign-in', 'Sign in'],
  ['TENANT', '/home', 'Back to home'],
  ['MANAGER', '/dashboard', 'Back to Today'],
])(
  'returns a %s visitor to the right destination from an unknown page',
  async (role, href, label) => {
    getSession.mockResolvedValue(role ? { role } : null);
    const html = renderToStaticMarkup(await NotFound());
    expect(html).toContain(`href="${href}"`);
    expect(html).toContain(label);
    expect(html).toContain('Go back');
    expect(html).not.toContain('Page unavailable');
  },
);
