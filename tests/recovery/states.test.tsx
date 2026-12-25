import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { EmptyState, LoadingState } from '@/components/RouteStates';
import { RouteError } from '@/components/RouteError';
import ManagerError from '@/app/(manager)/error';
import ManagerLoading from '@/app/(manager)/loading';
import ManagerNotFound from '@/app/(manager)/not-found';
import TenantError from '@/app/(tenant)/error';
import TenantLoading from '@/app/(tenant)/loading';
import TenantNotFound from '@/app/(tenant)/not-found';
import PublicError from '@/app/error';
import PublicLoading from '@/app/loading';
import PublicNotFound from '@/app/not-found';

const error = Object.assign(new Error('test failure'), { digest: 'test-digest' });
const reset = () => {};

const at = vi.hoisted(() => ({ pathname: '/tenants' }));
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  usePathname: () => at.pathname,
}));
vi.mock('@/lib/auth/server-session', () => ({ getSession: async () => null }));

it('renders the shared error state with retry and a boundary-specific return link', () => {
  const html = renderToStaticMarkup(
    <RouteError error={error} reset={reset} homeHref="/dashboard" homeLabel="Back to dashboard" />,
  );
  expect(html).toContain('role="alert"');
  expect(html).not.toContain('Page unavailable');
  expect(html).toContain('<h2>Something went wrong</h2>');
  expect(html).toContain('We couldn’t load this page.');
  expect(html).toContain('Try again');
  expect(html).toContain('href="/dashboard"');
  expect(html).toContain('Back to dashboard');
});

it('supports an explicit h1 for standalone error boundaries', () => {
  const html = renderToStaticMarkup(
    <RouteError error={error} reset={reset} headingLevel={1} homeHref="/" homeLabel="Return" />,
  );
  expect(html).toContain('<h1>Something went wrong</h1>');
  expect(html).not.toContain('<h2>Something went wrong</h2>');
});

it('renders the shared empty state with an optional eyebrow and primary action', () => {
  const html = renderToStaticMarkup(
    <EmptyState
      eyebrow="Page unavailable"
      title="Page not found"
      description="This page is unavailable."
      action="Return to your account"
      href="/"
      variant="primary"
    />,
  );
  expect(html).toContain('Page unavailable');
  expect(html).toContain('<h2>Page not found</h2>');
  expect(html).toContain('This page is unavailable.');
  expect(html).toContain('href="/"');
  expect(html).toContain('btn-primary');
});

it('supports an explicit h1 for standalone empty states', () => {
  const html = renderToStaticMarkup(
    <EmptyState
      headingLevel={1}
      title="Page not found"
      description="This page is unavailable."
      action="Return to your account"
      href="/"
    />,
  );
  expect(html).toContain('<h1>Page not found</h1>');
  expect(html).not.toContain('<h2>Page not found</h2>');
});

it('announces loading with a visible label and skeleton regions', () => {
  const html = renderToStaticMarkup(<LoadingState />);
  expect(html).toContain('role="status"');
  expect(html).toContain('Loading page…');
  expect(html).toContain('aria-hidden="true"');
});

it('keeps manager, tenant and public recovery destinations distinct', async () => {
  const managerError = renderToStaticMarkup(<ManagerError error={error} reset={reset} />);
  expect(managerError).toContain('<h2>Something went wrong</h2>');
  expect(managerError).toContain('href="/dashboard"');
  expect(managerError).toContain('Back to Today');

  // The four places have no other heading, and Today is where that link leads.
  at.pathname = '/properties';
  const homesError = renderToStaticMarkup(<ManagerError error={error} reset={reset} />);
  expect(homesError).toContain('<h1>Something went wrong</h1>');
  expect(homesError).toContain('Back to Today');
  at.pathname = '/dashboard';
  const todayError = renderToStaticMarkup(<ManagerError error={error} reset={reset} />);
  expect(todayError).toContain('<h1>Something went wrong</h1>');
  expect(todayError).toContain('Try again');
  expect(todayError).not.toContain('Back to Today');

  // The bar above a tenant's pages has the first heading.
  const tenantError = renderToStaticMarkup(<TenantError error={error} reset={reset} />);
  expect(tenantError).toContain('<h2>Something went wrong</h2>');
  expect(tenantError).toContain('href="/home"');
  expect(tenantError).toContain('Back to home');

  const publicError = renderToStaticMarkup(<PublicError error={error} reset={reset} />);
  expect(publicError).toContain('<h1>Something went wrong</h1>');
  expect(publicError).toContain('href="/"');
  expect(publicError).toContain('Return to your account');

  const managerNotFound = renderToStaticMarkup(<ManagerNotFound />);
  expect(managerNotFound).toContain('<h2>Page not found</h2>');
  expect(managerNotFound).toContain('href="/dashboard"');
  expect(managerNotFound).toContain('Back to Today');

  const tenantNotFound = renderToStaticMarkup(<TenantNotFound />);
  expect(tenantNotFound).toContain('<h2>Page not found</h2>');
  expect(tenantNotFound).toContain('href="/home"');
  expect(tenantNotFound).toContain('Back to home');

  const publicNotFound = renderToStaticMarkup(await PublicNotFound());
  expect(publicNotFound).toContain('<h1>Page not found</h1>');
  expect(publicNotFound).toContain('href="/sign-in"');
  expect(publicNotFound).toContain('Sign in');
});

it('renders loading states for every boundary', () => {
  for (const page of [
    renderToStaticMarkup(<ManagerLoading />),
    renderToStaticMarkup(<TenantLoading />),
    renderToStaticMarkup(<PublicLoading />),
  ]) {
    expect(page).toContain('role="status"');
    expect(page).toContain('Loading page…');
  }
});
