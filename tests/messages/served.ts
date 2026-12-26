import { vi } from 'vitest';
import type {
  Everyone,
  Household,
  Inbox,
  Notice,
  Row,
  Said,
  SentFile,
  Talker,
  Thread,
} from '@/lib/messages/core';

/** What a server has to say about messages, and one that a test stands in for. */

export const NOW = '2026-12-24T18:00:00.000Z';

/** Said by a tenant, unless a test says otherwise, a minute after the one before. */
export const said = (number: number, text: string, over: Partial<Said> = {}): Said => ({
  id: `m${number}`,
  key: null,
  number,
  side: 'TENANT',
  by: 'Kim Lee',
  mine: false,
  text,
  at: new Date(Date.parse('2026-12-24T15:00:00.000Z') + number * 60_000).toISOString(),
  everyoneAt: null,
  files: [],
  ...over,
});
export const team = { side: 'LANDLORD', by: 'Jordan Mills' } as const;
export const file = (name: string, over: Partial<SentFile> = {}): SentFile => ({
  id: name.replace(/\W/g, '-'),
  name,
  sizeBytes: 120_000,
  photo: /\.(jpg|png)$/.test(name),
  ...over,
});
export const talker = (name: string, over: Partial<Talker> = {}): Talker => ({
  id: name.split(' ')[0].toLowerCase(),
  name,
  phone: null,
  reach: 'app',
  seen: 0,
  mail: null,
  ...over,
});
/** A conversation as the landlord has it. */
export const thread = (people: Talker[], messages: Said[], over: Partial<Thread> = {}): Thread => ({
  members: people
    .map(({ id }) => id)
    .sort()
    .join(','),
  names: people.map(({ name }) => name),
  home: { unitId: '1a', name: 'Maple Court 1A', no: '1A', left: false },
  people,
  messages,
  unread: false,
  ...over,
});
export const row = (names: string[], text: string, over: Partial<Row> = {}): Row => ({
  members: names
    .map((name) => name.split(' ')[0].toLowerCase())
    .sort()
    .join(','),
  names,
  home: 'Maple Court 1A',
  no: '1A',
  unread: false,
  at: '2026-12-24T15:01:00.000Z',
  by: null,
  text,
  ...over,
});
export const household = (
  names: string[],
  no: string,
  over: Partial<Household> = {},
): Household => ({
  members: names
    .map((name) => name.split(' ')[0].toLowerCase())
    .sort()
    .join(','),
  people: names.map((name) => ({ id: name.split(' ')[0].toLowerCase(), name })),
  home: `Maple Court ${no}`,
  no,
  living: true,
  left: false,
  ...over,
});

type Sent = Record<string, string | File[]>;
type Fault = { status: number; error?: string } | 'offline';

/** Answers what a page asks for, and keeps what it is told. */
export function served(
  given: Partial<Pick<Inbox, 'rows' | 'notices' | 'more' | 'people'>> & {
    threads?: Thread[];
    everyone?: Everyone[];
    /** What stands before the messages of a conversation. */
    before?: Record<string, Said[]>;
  } = {},
) {
  const state = {
    rows: given.rows ?? [],
    notices: (given.notices ?? []) as Notice[],
    more: given.more ?? false,
    people: given.people ?? null,
    threads: Object.fromEntries((given.threads ?? []).map((one) => [one.members, one])),
    everyone: Object.fromEntries((given.everyone ?? []).map((one) => [one.said.id, one])),
    before: given.before ?? {},
  };
  /** What was asked for, without what was sent. */
  const asked: string[] = [];
  const sent: Sent[] = [];
  const seen: object[] = [];
  /** What the next requests get instead of an answer, in turn. */
  const faults: Fault[] = [];
  /** Holds back the answers to what is sent until a test lets them go. */
  let gate: Promise<void> | null = null;
  /** Holds back the next answer to a question. */
  let slow: Promise<void> | null = null;
  const reply = (status: number, body: unknown) => ({
    ok: status < 400,
    status,
    json: async () => structuredClone(body),
  });
  const read = (query: URLSearchParams): Inbox | Pick<Thread, 'messages'> => {
    const [members, everyone] = [query.get('with'), query.get('sent')];
    if (query.has('before')) return { messages: state.before[members!] ?? [] };
    return {
      rows: state.rows,
      notices: state.notices,
      more: state.more,
      thread: (members && state.threads[members]) || null,
      everyone: (everyone && state.everyone[everyone]) || null,
      people: query.has('people') ? state.people : null,
    };
  };
  const fetch = vi.fn(async (address: string, init: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(address, 'http://app.test');
    if (pathname === '/api/messages/seen') {
      seen.push(JSON.parse(String(init.body)));
      return reply(204, null);
    }
    const posts = init.method === 'POST';
    let body: Sent = {};
    if (posts) {
      const form = init.body as FormData;
      const files = form.getAll('file') as File[];
      body = Object.fromEntries(
        [...form.entries()].filter(([name]) => name !== 'file').map(([k, v]) => [k, String(v)]),
      );
      if (files.length) body.files = files;
      sent.push(body);
      if (gate) await gate;
    } else asked.push(searchParams.toString());
    const fault = faults.shift();
    if (fault === 'offline') throw new TypeError('Failed to fetch');
    if (fault) return reply(fault.status, { error: fault.error });
    if (!posts) {
      // What it says is how things stood when it was asked.
      const answer = reply(200, structuredClone(read(searchParams)));
      const wait = slow;
      slow = null;
      if (wait) await wait;
      return answer;
    }
    const id = `new-${sent.length}`;
    if (typeof body.with === 'string') {
      const open = state.threads[body.with];
      const number = (open.messages.at(-1)?.number ?? 0) + 1;
      const files = (Array.isArray(body.files) ? body.files : []).map(({ name }) => file(name));
      const mine = { ...team, id, key: String(body.key), mine: true, files };
      state.threads[body.with] = {
        ...open,
        messages: [...open.messages, said(number, String(body.text), mine)],
      };
    }
    return reply(201, { id });
  });
  return {
    state,
    asked,
    sent,
    seen,
    faults,
    fetch,
    /** From now on nothing that is sent arrives until this is called. */
    hold: () => {
      let open = () => {};
      gate = new Promise((go) => (open = go));
      return () => {
        gate = null;
        open();
      };
    },
    /** The next answer to a question doesn't arrive until this is called. */
    holdNext: () => {
      let open = () => {};
      slow = new Promise((go) => (open = go));
      return () => open();
    },
    /** What the page was given when it was opened there. */
    inbox: (address = '') => read(new URLSearchParams(address)) as Inbox,
  };
}
