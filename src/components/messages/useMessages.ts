import { useCallback, useEffect, useRef, useState } from 'react';
import { ROWS, type Inbox, type Thread } from '@/lib/messages/core';
import { newId } from '@/lib/new-id';
import { joined } from './groups';
import { post, type Chosen, type Draft } from './sending';

/** So often somebody who looks at a conversation finds out what is new in it. */
const EVERY_MS = 15_000;

/** A message on its way. It stays until the conversation has it. */
export type Going = Draft & {
  key: string;
  /** The conversation it goes to. */
  members: string;
  at: string;
  /** It has arrived. */
  sent?: boolean;
  /** Why it hasn't: null when nobody knows, and it can be tried again. */
  problem?: string | null;
};

/** What is open beside the list. */
export type Asked = { members?: string; sent?: string; people?: boolean };

const tellSeen = (body: { with: string } & ({ number: number } | { unread: true })) =>
  fetch('/api/messages/seen', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    // Also when they are gone the next moment.
    keepalive: true,
  }).catch(() => {});

/**
 * Somebody's conversations while they look at them. What has been loaded of one stays: messages don't
 * change, and there are only ever more of them.
 */
export function useMessages(given: Inbox, asked: Asked) {
  const [list, setList] = useState<Pick<Inbox, 'rows' | 'notices' | 'more'>>(given);
  const [threads, setThreads] = useState<Record<string, Thread>>(() =>
    given.thread ? { [given.thread.members]: given.thread } : {},
  );
  const [everyone, setEveryone] = useState(given.everyone);
  const [people, setPeople] = useState(given.people);
  /** Which of what was asked for isn't there. */
  const [gone, setGone] = useState(() =>
    (asked.members && !given.thread) || (asked.sent && !given.everyone)
      ? (asked.members ?? asked.sent)
      : undefined,
  );
  const [failed, setFailed] = useState(false);
  const [take, setTake] = useState(ROWS);
  const [going, setGoing] = useState<Going[]>([]);
  /** What went along with each that was sent from here. */
  const [files, setFiles] = useState<Record<string, readonly Chosen[]>>({});

  const wanted = { ...asked, take };
  const now = useRef(wanted);
  useEffect(() => {
    now.current = wanted;
  });
  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    const { members, sent, people, take } = now.current;
    const query = new URLSearchParams({
      ...(members && { with: members }),
      ...(sent && { sent }),
      ...(people && { people: '1' }),
      ...(take > ROWS && { rows: String(take) }),
    });
    let inbox: Inbox;
    try {
      const answer = await fetch(`/api/messages?${query}`);
      if (!answer.ok) throw new Error(`Answered ${answer.status}`);
      inbox = (await answer.json()) as Inbox;
    } catch {
      if (mine === turn.current) setFailed(true);
      return;
    }
    // Something else was asked for in the meantime, or the same once more.
    if (mine !== turn.current) return;
    const { thread } = inbox;
    setFailed(false);
    setList(inbox);
    if (thread) {
      const arrived = new Set(thread.messages.map(({ key }) => key));
      setThreads((all) => ({
        ...all,
        [thread.members]: {
          ...thread,
          messages: joined(all[thread.members]?.messages ?? [], thread.messages),
        },
      }));
      setGoing((all) => all.filter(({ key }) => !arrived.has(key)));
    }
    if (sent) setEveryone(inbox.everyone);
    if (inbox.people) setPeople(inbox.people);
    setGone((members && !thread) || (sent && !inbox.everyone) ? (members ?? sent) : undefined);
  }, []);

  // Something else was opened, or more of the list is wanted.
  const open = JSON.stringify([asked.members, asked.sent, Boolean(asked.people), take]);
  const before = useRef(open);
  useEffect(() => {
    if (before.current === open) return;
    before.current = open;
    void load();
  }, [open, load]);

  useEffect(() => {
    const again = () => {
      if (!document.hidden) void load();
    };
    const shown = ({ persisted }: PageTransitionEvent) => {
      if (persisted) again();
    };
    const timer = setInterval(again, EVERY_MS);
    document.addEventListener('visibilitychange', again);
    window.addEventListener('pageshow', shown);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', again);
      window.removeEventListener('pageshow', shown);
    };
  }, [load]);

  const mark = useCallback((members: string, unread: boolean) => {
    setThreads((all) => (all[members] ? { ...all, [members]: { ...all[members], unread } } : all));
    setList((all) => ({
      ...all,
      rows: all.rows.map((row) => (row.members === members ? { ...row, unread } : row)),
    }));
  }, []);

  // What is in front of somebody has been seen.
  const { members } = asked;
  const front = members ? threads[members] : undefined;
  const newest = front?.unread ? front.messages.at(-1)?.number : undefined;
  useEffect(() => {
    if (!members || !newest) return;
    const look = () => {
      if (document.hidden) return;
      void tellSeen({ with: members, number: newest });
      mark(members, false);
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => document.removeEventListener('visibilitychange', look);
  }, [members, newest, mark]);

  // One after the other, so that they arrive in the order they were written in.
  const line = useRef<Promise<void>>(Promise.resolve());
  const give = (one: Going) => {
    const change = (data: Partial<Going>) =>
      setGoing((all) => all.map((it) => (it.key === one.key ? { ...it, ...data } : it)));
    line.current = line.current.then(async () => {
      const answer = await post({ with: one.members }, one);
      if ('error' in answer) return change({ problem: answer.error });
      change({ sent: true });
      await load();
    });
  };
  // Whoever leaves now would lose them.
  const busy = going.some(({ sent }) => !sent);
  useEffect(() => {
    if (!busy) return;
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [busy]);

  return {
    ...list,
    threads,
    everyone,
    people,
    gone,
    /** What was asked for last couldn't be loaded. */
    failed,
    going,
    filesOf: (key: string) => files[key],
    reload: load,
    more: list.more ? () => setTake((rows) => rows + ROWS) : null,
    /** What was written before the first one that is there. */
    earlier: async (members: string) => {
      const before = threads[members].messages[0].number;
      const answer = await fetch(
        `/api/messages?${new URLSearchParams({ with: members, before: String(before) })}`,
      );
      if (!answer.ok) throw new Error(`Answered ${answer.status}`);
      const { messages } = (await answer.json()) as Pick<Thread, 'messages'>;
      setThreads((all) => ({
        ...all,
        [members]: { ...all[members], messages: joined(messages, all[members].messages) },
      }));
    },
    keepUnread: async (members: string) => {
      await tellSeen({ with: members, unread: true });
      mark(members, true);
    },
    send: (members: string, draft: Draft) => {
      const one: Going = { ...draft, members, key: newId(), at: new Date().toISOString() };
      setGoing((all) => [...all, one]);
      if (one.files.length) setFiles((all) => ({ ...all, [one.key]: one.files }));
      give(one);
    },
    again: (one: Going) => {
      setGoing((all) => all.map((it) => (it.key === one.key ? { ...it, problem: undefined } : it)));
      give(one);
    },
    drop: ({ key }: Going) => setGoing((all) => all.filter((one) => one.key !== key)),
  };
}
export type Messages = ReturnType<typeof useMessages>;
