// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
  requireArea: vi.fn(),
  requireTenantRole: vi.fn(),
  loadInbox: vi.fn(),
  sessionChannel: vi.fn(),
  managerContact: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('Not found');
  },
  usePathname: () => window.location.pathname,
  useRouter: () => ({ replace: fixture.replace }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
vi.mock('@/lib/auth/access', () => ({
  requireArea: fixture.requireArea,
  requireTenantRole: fixture.requireTenantRole,
}));
vi.mock('@/lib/messages/load', () => ({ loadInbox: fixture.loadInbox }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: fixture.sessionChannel }));
vi.mock('@/lib/tenant-portal', () => ({ managerContact: fixture.managerContact }));

import InboxPage from '@/app/(manager)/inbox/page';
import TenantMessagesPage from '@/app/(tenant)/messages/page';
import { ToastProvider } from '@/components/ui';
import { said, served, talker, thread } from './served';

type Asked = Record<string, string | string[]>;
const opens = async (Page: typeof InboxPage, asked: Asked = {}) => {
  const query = new URLSearchParams(Object.entries(asked).map(([k, v]) => [k, String(v)]));
  window.history.replaceState(null, '', `/messages?${query}`);
  render(<ToastProvider>{await Page({ searchParams: Promise.resolve(asked) })}</ToastProvider>);
};

beforeEach(() => {
  vi.resetAllMocks();
  window.matchMedia = vi.fn(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  HTMLDialogElement.prototype.close = vi.fn();
  Element.prototype.scrollTo = vi.fn();
  vi.stubGlobal('fetch', served().fetch);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('the landlord’s messages', () => {
  const session = {
    role: 'MANAGER',
    subjectId: 'jordan',
    organizationId: 'org',
    name: 'Jordan Mills',
  };
  const reader = { organizationId: 'org', side: 'LANDLORD', id: 'jordan', name: 'Jordan Mills' };
  beforeEach(() => {
    fixture.requireArea.mockResolvedValue(session);
    fixture.loadInbox.mockResolvedValue(
      served({ threads: [thread([talker('Kim Lee')], [said(1, 'Hello')])] }).inbox('with=kim'),
    );
  });

  it.each([
    [{}, {}],
    [{ with: 'kim' }, { members: 'kim' }],
    [{ sent: 'm1' }, { sent: 'm1' }],
    [{ new: '1' }, { people: true }],
    [{ everyone: 'maple' }, { people: true }],
    [{ with: ['kim', 'sam'], sent: '' }, {}],
  ] as [Asked, object][])('are loaded for %j', async (asked, opened) => {
    await opens(InboxPage, asked);
    expect(fixture.requireArea).toHaveBeenCalledWith('LEASING');
    expect(fixture.loadInbox).toHaveBeenCalledWith(
      reader,
      { members: undefined, sent: undefined, people: false, ...opened },
      { mails: expect.any(Function) },
    );
    expect(screen.queryByText('Not sent. Try again.')).toBeNull();
  });

  it('know whether emails go out only when they need to', async () => {
    await opens(InboxPage);
    expect(fixture.sessionChannel).not.toHaveBeenCalled();
    const { mails } = fixture.loadInbox.mock.calls[0][2] as { mails: () => Promise<boolean> };
    for (const [mode, goOut] of [
      ['live', true],
      ['sandbox', true],
      ['off', false],
    ]) {
      fixture.sessionChannel.mockResolvedValueOnce({ mode });
      expect(await mails()).toBe(goOut);
    }
  });

  it('say when a form that was sent by itself didn’t arrive', async () => {
    await opens(InboxPage, { with: 'kim', notice: 'not-sent' });
    await waitFor(() => expect(screen.getByText('Not sent. Try again.')).toBeTruthy());
    expect(fixture.replace).toHaveBeenCalledWith('/messages?with=kim', { scroll: false });
  });
});

describe('a tenant’s messages', () => {
  beforeEach(() => {
    fixture.requireTenantRole.mockResolvedValue({
      role: 'TENANT',
      subjectId: 'login',
      tenantId: 'alex',
      organizationId: 'org',
      name: 'Alex Rivera',
    });
    fixture.managerContact.mockResolvedValue({ name: 'Jordan Mills' });
    const own = { ...thread([], []), members: 'alex', names: [], home: null };
    fixture.loadInbox.mockResolvedValue(served({ threads: [own] }).inbox('with=alex'));
  });
  const field = () => screen.getByRole<HTMLTextAreaElement>('textbox').value;

  it('are read by themselves, never by the login', async () => {
    await opens(TenantMessagesPage, { with: 'alex,kim' });
    expect(fixture.loadInbox).toHaveBeenCalledWith(
      { organizationId: 'org', side: 'TENANT', id: 'alex', name: 'Alex Rivera' },
      { members: 'alex,kim' },
    );
    expect(fixture.managerContact).toHaveBeenCalledWith('org');
  });

  it.each([
    [{ ask: 'renew' }, 'I’d like to renew my lease.'],
    [{ ask: 'something else' }, ''],
    [{ ask: 'toString' }, ''],
    [{ ask: ['renew', 'renew'] }, ''],
    [{}, ''],
  ] as [Asked, string][])('begin with %j as %j', async (asked, text) => {
    await opens(TenantMessagesPage, asked);
    expect(field()).toBe(text);
    expect(screen.queryByText('Not sent. Try again.')).toBeNull();
  });

  it('say when a form that was sent by itself didn’t arrive', async () => {
    await opens(TenantMessagesPage, { notice: 'not-sent' });
    await waitFor(() => expect(screen.getByText('Not sent. Try again.')).toBeTruthy());
  });
});
