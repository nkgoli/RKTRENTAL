// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  accept: vi.fn(),
  landing: vi.fn(),
  session: vi.fn(),
  signIn: vi.fn(),
  company: vi.fn(),
  redirect: vi.fn((href: string): never => {
    throw new Error(`redirect:${href}`);
  }),
}));
vi.mock('next/navigation', () => ({ redirect: mocks.redirect }));
vi.mock('@/lib/auth/accounts', () => ({
  readInvite: mocks.read,
  acceptInvite: mocks.accept,
  landingPage: mocks.landing,
}));
vi.mock('@/lib/auth/server-session', () => ({
  getSession: mocks.session,
  startSession: mocks.signIn,
}));
vi.mock('@/lib/company/load', () => ({ loadCompany: mocks.company }));
vi.mock('@/app/(auth)/sign-in/actions', () => ({ signInAction: vi.fn() }));
import WelcomePage from '@/app/(auth)/welcome/[token]/page';
import { chooseFirstPasswordAction } from '@/app/(auth)/welcome/[token]/actions';
import { WrongPasswordError } from '@/lib/auth/first-password';
import { company } from '../support/company';

const alex = {
  id: 'alex',
  organizationId: 'org',
  role: 'TENANT',
  name: 'alex wu',
  email: 'alex@example.test',
  tenant: { id: 'tenant', name: 'Alex Wu' },
};
const show = async (lease?: string) =>
  render(
    await WelcomePage({
      params: Promise.resolve({ token: 'invite-token' }),
      searchParams: Promise.resolve(lease ? { lease } : {}),
    }),
  );
const password = () => screen.getByLabelText('Choose a password') as HTMLInputElement;
const go = () => userEvent.click(screen.getByRole('button', { name: /^Continue/ }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.read.mockResolvedValue({ user: alex, used: false, known: false });
  mocks.landing.mockResolvedValue('/home');
  mocks.session.mockResolvedValue(null);
  mocks.company.mockResolvedValue(company());
});
afterEach(cleanup);

describe('the page an invite opens', () => {
  it('greets them by name and asks for a password only', async () => {
    mocks.landing.mockResolvedValue('/sign/leases/lease-1');
    const { container } = await show('lease-1');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Welcome, Alex Wu');
    expect(screen.getByLabelText('Email')).toHaveProperty('value', 'alex@example.test');
    expect(screen.getByLabelText('Email')).toHaveProperty('readOnly', true);
    expect(password().autocomplete).toBe('new-password');
    expect(screen.getByRole('button', { name: 'Continue to the lease' })).toBeTruthy();
    expect(container.querySelector('input[name=lease]')).toHaveProperty('value', 'lease-1');
    expect(mocks.landing.mock.calls[0]![1]).toBe('lease-1');
  });

  it('is the company’s own once that has said how to reach it', async () => {
    const mark = () => document.querySelector('[class*="brand"]');
    await show();
    expect(mark()?.textContent).toBe('RocketRental');
    cleanup();
    mocks.company.mockResolvedValue(company('Harbor Homes', { phone: '(512) 555-0188' }));
    await show();
    expect(mocks.company).toHaveBeenLastCalledWith('org');
    expect(mark()?.textContent).toBe('Harbor Homes');
    cleanup();
    const logo = { href: '/logo/one.png?v=1', width: 600, height: 100 };
    mocks.company.mockResolvedValue(company('Harbor Homes', { logo }));
    await show();
    expect(screen.getByRole('img', { name: 'Harbor Homes' }).getAttribute('src')).toBe(logo.href);
    expect(mark()?.textContent).toBe('');
  });

  it('does not promise a lease that is not there', async () => {
    const { container } = await show();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeTruthy();
    expect(container.querySelector('input[name=lease]')).toBeNull();
  });

  it('checks the password before it leaves, and can show it', async () => {
    await show();
    await userEvent.type(password(), 'short');
    await go();
    expect(mocks.accept).not.toHaveBeenCalled();
    expect(password().getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Use at least 12 characters.')).toBeTruthy();
    expect(document.activeElement).toBe(password());
    await userEvent.click(screen.getByRole('button', { name: 'Show characters' }));
    expect(password().type).toBe('text');
    await userEvent.type(password(), ' but longer now');
    expect(password().getAttribute('aria-invalid')).toBe('false');
  });

  it('asks whoever has a password already for that one', async () => {
    mocks.read.mockResolvedValue({ user: alex, used: false, known: true });
    mocks.accept.mockRejectedValue(new WrongPasswordError());
    await show();
    const own = screen.getByLabelText('Your password') as HTMLInputElement;
    expect(own.autocomplete).toBe('current-password');
    expect(screen.queryByText('At least 12 characters')).toBeNull();
    expect(screen.getByRole('link', { name: 'Forgot password?' }).getAttribute('href')).toBe(
      '/recover',
    );
    await go();
    expect(screen.getByText('Enter your password.')).toBeTruthy();
    expect(mocks.accept).not.toHaveBeenCalled();
    // However short: it is theirs, and only the server knows it.
    await userEvent.type(own, 'short');
    await go();
    await screen.findByText('That isn’t the password for this email.');
    expect(mocks.accept).toHaveBeenCalledWith('invite-token', 'short');
    await waitFor(() => expect(document.activeElement).toBe(own));
  });

  it('says so when the link was used meanwhile, and offers another', async () => {
    mocks.accept.mockResolvedValue(null);
    await show();
    await userEvent.type(password(), 'long enough secret');
    await go();
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toContain('This link no longer works.'),
    );
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('alert')));
    expect(screen.getByRole('link', { name: 'Get a new link' }).getAttribute('href')).toBe(
      '/recover',
    );
  });

  it('leads a used link to sign in, or straight on for whoever is signed in already', async () => {
    mocks.read.mockResolvedValue({ user: alex, used: true });
    mocks.landing.mockResolvedValue('/sign/leases/lease-1');
    // Somebody else at this browser signs in as themselves.
    mocks.session.mockResolvedValue({ subjectId: 'jordan', name: 'Jordan Mills' });
    const { container } = await show('lease-1');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Welcome back');
    expect(screen.getByLabelText('Email address')).toHaveProperty('value', 'alex@example.test');
    expect(container.querySelector('input[name=next]')).toHaveProperty(
      'value',
      '/sign/leases/lease-1',
    );
    mocks.session.mockResolvedValue({ subjectId: 'alex', name: 'Alex Wu' });
    await expect(show('lease-1')).rejects.toThrow('redirect:/sign/leases/lease-1');
  });

  it('warns whoever is signed in that this signs them out', async () => {
    const jordan = { subjectId: 'jordan', name: 'Jordan Mills', email: 'jordan@example.test' };
    mocks.session.mockResolvedValue(jordan);
    await show();
    expect(screen.getByText('This signs Jordan Mills out.')).toBeTruthy();
    cleanup();
    // The same person, in another of their accounts.
    mocks.session.mockResolvedValue({ ...jordan, email: 'Alex@example.test' });
    await show();
    expect(screen.queryByText(/signs .* out/)).toBeNull();
  });

  it('tells nothing about a link that does not hold', async () => {
    mocks.read.mockResolvedValue(null);
    await show('lease-1');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('This link no longer works');
    expect(screen.getByRole('link', { name: 'Get a new link' }).getAttribute('href')).toBe(
      '/recover',
    );
    expect(screen.queryByLabelText('Email')).toBeNull();
  });
});

describe('choosing the password', () => {
  const choose = (value: string, lease = '') => {
    const data = new FormData();
    data.set('token', 'invite-token');
    data.set('password', value);
    data.set('lease', lease);
    return chooseFirstPasswordAction({ attempt: 0 }, data);
  };

  it('signs them in and goes on to the lease', async () => {
    const identity = { subjectId: 'alex', role: 'TENANT' };
    mocks.accept.mockResolvedValue(identity);
    mocks.landing.mockResolvedValue('/sign/leases/lease-1');
    await expect(choose('long enough secret', 'lease-1')).rejects.toThrow(
      'redirect:/sign/leases/lease-1',
    );
    expect(mocks.accept).toHaveBeenCalledWith('invite-token', 'long enough secret');
    expect(mocks.signIn).toHaveBeenCalledWith(identity);
    expect(mocks.landing).toHaveBeenCalledWith(identity, 'lease-1');
  });

  it('checks again on the server and never gives the password back', async () => {
    expect(await choose('short')).toEqual({ attempt: 1, password: 'Use at least 12 characters.' });
    expect(mocks.accept).not.toHaveBeenCalled();
    mocks.accept.mockResolvedValue(null);
    const stale = await choose('long enough secret');
    expect(stale).toMatchObject({ stale: true });
    mocks.accept.mockRejectedValue(new Error('database down'));
    const failed = await choose('long enough secret');
    expect(failed).toEqual({
      attempt: 1,
      error: 'Your password could not be saved. Try again.',
    });
    expect(JSON.stringify([stale, failed])).not.toContain('long enough secret');
    expect(mocks.signIn).not.toHaveBeenCalled();
  });
});
