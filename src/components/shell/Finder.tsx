'use client';

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { may, mayOpen, type Member } from '@/lib/auth/areas';
import type { Found, Hit } from '@/lib/find/search';
import look from '../look/look.module.css';
import { cx } from '../ui/cx';
import styles from './finder.module.css';
import { follow } from './go';
import { Icon, type IconName } from './Icons';
import { useMember } from './member';
import { addable, MANAGER_PAGES } from './nav';

type Row = Pick<Hit, 'key' | 'title' | 'sub' | 'href' | 'tab' | 'no' | 'mark'> & { icon: IconName };
const NOTHING: Found = { people: [], homes: [], files: [], one: null };
/** What was found, and for which words. */
type Answer = { to: string; found: Found; failed?: boolean };
const NO_ANSWER: Answer = { to: '', found: NOTHING };
/** Somebody who types quickly is not answered letter by letter. */
const PAUSE_MS = 120;

const PAGES: (Row & { words: string })[] = MANAGER_PAGES.filter(({ hidden }) => !hidden).map(
  ({ label, title, href, icon, words }) => ({
    key: href,
    title: label,
    sub: '',
    href,
    icon,
    no: '',
    mark: 'plain',
    words: [label, title, words].join(' ').toLowerCase(),
  }),
);

/** What can be added: to the home that was found, or anywhere. */
function adding(one: Found['one'], words: string[], who: Member): Row[] {
  const row = { no: '', mark: 'plain' as const };
  if (one)
    return [
      ...(one.lives && may(who, 'MONEY')
        ? [
            {
              ...row,
              key: 'payment',
              icon: 'money' as const,
              title: 'Payment',
              sub: one.name,
              href: `/properties?home=${one.id}&form=payment`,
            },
          ]
        : []),
      ...(may(who, 'REPAIRS')
        ? [
            {
              ...row,
              key: 'repair',
              icon: 'fix' as const,
              title: 'Repair',
              sub: one.name,
              href: `/properties?home=${one.id}&form=repair&look=repairs`,
            },
          ]
        : []),
    ];
  return addable(who)
    .filter(({ label }) => words.every((word) => `new add ${label}`.toLowerCase().includes(word)))
    .map(({ key, label, href, icon }) => ({ ...row, key, title: label, sub: '', href, icon }));
}

/** People, homes, files and pages by name, over whatever is open. */
export function Finder({ close }: { close: () => void }) {
  const who = useMember();
  const pages = PAGES.filter(({ href }) => mayOpen(who, href));
  const what = may(who, 'LEASING') ? 'erson, home or file' : 'erson or home';
  const dialog = useRef<HTMLDialogElement>(null);
  const [typed, setTyped] = useState('');
  const [answer, setAnswer] = useState(NO_ANSWER);
  const asked = typed.trim();
  useEffect(() => {
    const own = dialog.current!;
    const opener = document.activeElement;
    own.showModal();
    return () => {
      own.close();
      if (opener instanceof HTMLElement && opener.isConnected)
        opener.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (!asked) return;
    const stop = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/find', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ q: asked }),
          signal: stop.signal,
        });
        // Signed out in the meantime: the page asks to sign in again.
        if (response.status === 401 || response.redirected) return window.location.reload();
        if (!response.ok) throw new Error(String(response.status));
        const found: Found = await response.json();
        if (!stop.signal.aborted) setAnswer({ to: asked, found });
      } catch {
        if (!stop.signal.aborted) setAnswer({ to: asked, found: NOTHING, failed: true });
      }
    }, PAUSE_MS);
    return () => {
      window.clearTimeout(timer);
      stop.abort();
    };
  }, [asked]);

  const words = asked.toLowerCase().split(/\s+/).filter(Boolean);
  const { found } = answer;
  const groups: { name: string; rows: Row[] }[] = asked
    ? [
        { name: 'People', rows: found.people },
        { name: 'Homes', rows: found.homes },
        { name: 'Files', rows: found.files },
        {
          name: 'Go to',
          rows: pages
            .filter((page) => words.every((word) => page.words.includes(word)))
            .slice(0, 4),
        },
        { name: 'Add', rows: adding(found.one, words, who) },
      ].filter(({ rows }) => rows.length)
    : [];
  const none = asked && !groups.length && answer.to === asked;

  const links = () => [...(dialog.current?.querySelectorAll<HTMLAnchorElement>('a') ?? [])];
  const step = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    const all = links();
    const at = all.indexOf(document.activeElement as HTMLAnchorElement);
    if (event.key === 'Enter' && at < 0) {
      event.preventDefault();
      if (asked) all[0]?.click();
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    event.preventDefault();
    const next = at + (event.key === 'ArrowDown' ? 1 : -1);
    if (next < 0) dialog.current?.querySelector('input')?.focus();
    else all[next]?.focus();
  };
  const row = ({ key, no, mark, icon, title, sub, href, tab }: Row, first?: boolean) => (
    <a
      key={key}
      className={cx(styles.hit, first && styles.first)}
      href={href}
      target={tab ? '_blank' : undefined}
      onClick={(event) => {
        if (tab || !follow(event, href)) close();
      }}
    >
      <span className={cx(look.plate, styles.plate)} data-mark={mark} aria-hidden="true">
        {no || <Icon name={icon} size={18} />}
      </span>
      <b>{title}</b>
      {sub && <span className={look.mute}>{sub}</span>}
    </a>
  );

  return (
    <dialog
      ref={dialog}
      className={styles.finder}
      aria-label="Find"
      onCancel={(event) => {
        event.preventDefault();
        close();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) close();
      }}
      onKeyDown={step}
    >
      <div className={styles.box}>
        <div className={styles.ask}>
          <Icon name="search" size={22} weight={2} />
          <input
            autoFocus
            type="text"
            role="searchbox"
            aria-label={`Find a p${what}`}
            placeholder={`P${what}`}
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            maxLength={80}
            value={typed}
            onChange={(event) => {
              setTyped(event.target.value);
              if (!event.target.value.trim()) setAnswer(NO_ANSWER);
            }}
          />
          <button type="button" className={look.ghost} aria-label="Close" onClick={close}>
            <Icon name="close" size={20} weight={2} />
          </button>
        </div>
        {groups.map(({ name, rows }, group) => (
          <section key={name} aria-label={name}>
            <h2>{name}</h2>
            {rows.map((one, index) => row(one, !group && !index))}
          </section>
        ))}
        {!asked && (
          <section aria-label="Go to" className={styles.pages}>
            <h2>Go to</h2>
            {pages.map((page) => row(page))}
          </section>
        )}
        <p className={none ? styles.nil : 'sr-only'} role="status">
          {none
            ? answer.failed
              ? 'The search did not answer. Try again.'
              : 'Nothing found'
            : groups.length
              ? `${groups.reduce((sum, { rows }) => sum + rows.length, 0)} found`
              : ''}
        </p>
      </div>
    </dialog>
  );
}
