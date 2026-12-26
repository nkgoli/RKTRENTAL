import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  session: vi.fn(),
  channel: vi.fn(),
  inbox: vi.fn(),
  thread: vi.fn(),
  send: vi.fn(),
  seen: vi.fn(),
  keep: vi.fn(),
  tell: vi.fn(),
}));
vi.mock('@/lib/auth/server-session', () => ({ getSession: mocks.session }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: mocks.channel }));
vi.mock('@/lib/messages/load', () => ({ loadInbox: mocks.inbox, loadThread: mocks.thread }));
vi.mock('@/lib/messages/news', () => ({ messageSent: mocks.tell }));
vi.mock('@/lib/messages/store', () => ({
  sendMessage: mocks.send,
  markSeen: mocks.seen,
  keepUnread: mocks.keep,
}));
import { GET, POST } from '@/app/api/messages/route';
import { POST as SEEN } from '@/app/api/messages/seen/route';
import { MessageError } from '@/lib/messages/core';

const manager = { organizationId: 'org', subjectId: 'jordan', name: 'Jordan', role: 'MANAGER' };
const tenant = {
  ...{ organizationId: 'org', subjectId: 'user', tenantId: 'alex', name: 'Alex' },
  role: 'TENANT',
};
const JORDAN = { organizationId: 'org', side: 'LANDLORD', id: 'jordan', name: 'Jordan' };
const ALEX = { organizationId: 'org', side: 'TENANT', id: 'alex', name: 'Alex' };
const at = 'http://localhost/api/messages';

beforeEach(() => {
  vi.resetAllMocks();
  mocks.session.mockResolvedValue(manager);
  mocks.channel.mockResolvedValue({ mode: 'sandbox' });
  mocks.inbox.mockResolvedValue({ rows: [] });
  mocks.send.mockResolvedValue({
    id: 'message',
    places: [{ conversationId: 'conversation', members: 'alex' }],
  });
});

const closed = [
  [null, 401],
  [{ ...manager, role: 'OWNER' }, 403],
  [{ ...manager, role: 'HELPER', areas: ['REPAIRS', 'MONEY'] }, 403],
] as const;

describe('reading', () => {
  it('is for whoever writes to tenants, and for tenants', async () => {
    for (const [session, status] of closed) {
      mocks.session.mockResolvedValue(session);
      expect((await GET(new Request(at))).status).toBe(status);
    }
    expect(mocks.inbox).not.toHaveBeenCalled();
    mocks.session.mockResolvedValue({ ...manager, role: 'HELPER', areas: ['LEASING'] });
    expect((await GET(new Request(at))).status).toBe(200);
    mocks.session.mockResolvedValue(tenant);
    const response = await GET(new Request(at));
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(mocks.inbox.mock.calls.map(([reader]) => reader)).toEqual([JORDAN, ALEX]);
  });

  it('brings what is open beside the list', async () => {
    await GET(new Request(`${at}?with=alex,sam&rows=60`));
    const [, opened, options] = mocks.inbox.mock.lastCall!;
    expect(opened).toEqual({ members: 'alex,sam', sent: undefined, people: false });
    expect(options.rows).toBe(60);
    expect(await options.mails()).toBe(true);
    mocks.channel.mockResolvedValue({ mode: 'off' });
    expect(await options.mails()).toBe(false);

    await GET(new Request(`${at}?sent=message&people=1&rows=99999`));
    expect(mocks.inbox.mock.lastCall!.slice(1)).toEqual([
      { members: undefined, sent: 'message', people: true },
      { rows: 1000, mails: expect.any(Function) },
    ]);
    for (const rows of ['-1', 'many', '1.5', '']) {
      await GET(new Request(`${at}?rows=${rows}`));
      expect(mocks.inbox.mock.lastCall![2].rows).toBeUndefined();
    }
  });

  it('goes back in one of them', async () => {
    mocks.thread.mockResolvedValue({ messages: ['older'], names: ['Alex'] });
    const response = await GET(new Request(`${at}?with=alex&before=51`));
    expect(await response.json()).toEqual({ messages: ['older'] });
    expect(mocks.thread).toHaveBeenCalledExactlyOnceWith(JORDAN, 'alex', { before: 51 });
    expect(mocks.inbox).not.toHaveBeenCalled();
    mocks.thread.mockResolvedValue(null);
    expect((await GET(new Request(`${at}?with=nobody&before=51`))).status).toBe(404);
  });
});

describe('sending', () => {
  const post = (fields: Record<string, string | File[]>, headers = {}) => {
    const body = new FormData();
    for (const [name, value] of Object.entries(fields))
      for (const one of Array.isArray(value) ? value : [value]) body.append(name, one);
    return POST(new Request(at, { method: 'POST', body, headers }));
  };
  const form = { accept: 'text/html,application/xhtml+xml' };
  const pdf = (name = 'a.pdf', size = 3) =>
    new File([new Uint8Array(size)], name, { type: 'application/pdf' });

  it('is for whoever writes to tenants, and for tenants', async () => {
    for (const [session, status] of closed) {
      mocks.session.mockResolvedValue(session);
      expect((await post({ with: 'alex', text: 'Hi' })).status).toBe(status);
    }
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it('hands over what was written, and lets everybody know', async () => {
    mocks.session.mockResolvedValue(tenant);
    const response = await post({
      with: 'sam,alex',
      text: 'Look',
      key: 'a-key-made-up-for-it',
      // An empty choice of files is sent as a file without a name.
      file: [pdf('Plan.pdf'), new File([], '')],
    });
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: 'message' });
    expect(mocks.send).toHaveBeenCalledExactlyOnceWith(ALEX, {
      to: { members: 'alex,sam' },
      text: 'Look',
      key: 'a-key-made-up-for-it',
      files: [{ name: 'Plan.pdf', type: 'application/pdf', body: new Uint8Array(3) }],
    });
    expect(mocks.tell).toHaveBeenCalledExactlyOnceWith(tenant, ['conversation']);

    mocks.session.mockResolvedValue(manager);
    await post({ building: 'maple', text: 'Hi' });
    expect(mocks.send.mock.lastCall![1]).toMatchObject({ to: { building: 'maple' }, key: '' });
  });

  it('says what is wrong with it', async () => {
    expect(
      await (await post({ with: 'alex', file: Array.from({ length: 6 }, () => pdf()) })).json(),
    ).toEqual({ error: 'A message can have up to 5 files.' });
    expect((await post({ with: 'alex', file: [pdf('a.exe')] })).status).toBe(409);
    expect(mocks.send).not.toHaveBeenCalled();
    mocks.send.mockRejectedValueOnce(new MessageError('Write something first.'));
    const refused = await post({ with: 'alex' });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toEqual({ error: 'Write something first.' });

    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.send.mockRejectedValueOnce(new Error('disk full'));
    const failed = await post({ with: 'alex', text: 'Hi' });
    expect(failed.status).toBe(500);
    expect(await failed.json()).toEqual({ error: 'The message could not be sent.' });
    expect(log).toHaveBeenCalledOnce();
    log.mockRestore();
    expect(mocks.tell).not.toHaveBeenCalled();
  });

  it('leads a form that sends itself back to its page', async () => {
    const goes = async (fields: Record<string, string>) => {
      const response = await post(fields, form);
      expect(response.status).toBe(303);
      return response.headers.get('location');
    };
    expect(await goes({ with: 'alex', text: 'Hi' })).toBe('/inbox?with=alex');
    expect(await goes({ building: 'maple', text: 'Hi' })).toBe('/inbox?sent=message');
    mocks.send.mockRejectedValue(new MessageError('Write something first.'));
    expect(await goes({ with: 'sam,alex' })).toBe('/inbox?with=alex,sam&notice=not-sent');
    expect(await goes({ building: 'maple' })).toBe('/inbox?notice=not-sent');
    // Nothing somebody made up gets into the address.
    expect(await goes({ with: 'alex\r\nset-cookie: a=b' })).toBe('/inbox?notice=not-sent');
    expect(await goes({ with: '//evil.example' })).toBe('/inbox?notice=not-sent');
    mocks.session.mockResolvedValue(tenant);
    expect(await goes({ with: 'alex' })).toBe('/messages?with=alex&notice=not-sent');
  });
});

describe('having looked at one', () => {
  const post = (body: unknown) =>
    SEEN(
      new Request(`${at}/seen`, {
        method: 'POST',
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    );

  it('is remembered for whoever did', async () => {
    for (const [session, status] of closed) {
      mocks.session.mockResolvedValue(session);
      expect((await post({ with: 'alex', number: 1 })).status).toBe(status);
    }
    expect(mocks.seen).not.toHaveBeenCalled();
    mocks.session.mockResolvedValue(tenant);
    expect((await post({ with: 'alex', number: 7 })).status).toBe(204);
    expect(mocks.seen).toHaveBeenCalledExactlyOnceWith(ALEX, 'alex', 7);
    expect(mocks.keep).not.toHaveBeenCalled();
  });

  it('can be taken back', async () => {
    expect((await post({ with: 'alex', unread: true })).status).toBe(204);
    expect(mocks.keep).toHaveBeenCalledExactlyOnceWith(JORDAN, 'alex');
    expect(mocks.seen).not.toHaveBeenCalled();
  });

  it('needs to know which', async () => {
    for (const body of ['', 'null', '[]', { number: 1 }, { with: 3 }, { with: '' }])
      expect((await post(body)).status).toBe(400);
    expect(mocks.seen).not.toHaveBeenCalled();
  });
});
