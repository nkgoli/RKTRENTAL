'use client';

import { Fragment, useMemo, useState } from 'react';
import type { Side } from '@/lib/auth/person';
import { firstName } from '@/lib/homes/look';
import { listText } from '@/lib/lease-create/format';
import { mailProblem, type MailStatus } from '@/lib/mail/status';
import type { Said, Talker, Thread } from '@/lib/messages/core';
import look from '../look/look.module.css';
import { MailNote } from '../mail/MailNote';
import { cx } from '../ui/cx';
import { Group, OnItsWay, usePhotos } from './Group';
import { daysOf } from './groups';
import styles from './messages.module.css';
import type { Drafts } from './sending';
import type { Going, Messages } from './useMessages';
import { dayKey, dayOf, timeOf, useClock } from './when';

/** What became of the landlord's newest message, or what went wrong with it. */
export function fateOf(
  people: readonly Talker[],
  number: number,
): { text: string; bad?: boolean; kept?: { mail: MailStatus; name: string } } {
  const names = (some: readonly Talker[]) => listText(some.map(({ name }) => firstName(name)));
  const seen = people.filter((one) => one.seen >= number);
  if (seen.length === people.length) return { text: 'Seen' };
  if (seen.length) return { text: `Seen by ${names(seen)}` };
  for (const { mail, name } of people) {
    const problem = mail && mailProblem(mail, firstName(name));
    if (problem) return { text: problem, bad: true };
  }
  if (people.every(({ reach }) => reach === 'none')) return { text: 'Not delivered', bad: true };
  // A sandbox sends no emails. Theirs is there to look at.
  if (people.every(({ reach }) => reach !== 'app'))
    for (const { mail, name } of people)
      if (mail?.state === 'kept') return { text: 'Kept', kept: { mail, name: firstName(name) } };
  return { text: people.some(({ mail }) => mail?.state === 'sent') ? 'Emailed' : 'Sent' };
}

/** What was written, the newest at the bottom and in sight. */
export function Conversation({
  thread,
  side,
  messages: { going, earlier, again, drop, filesOf },
  drafts,
}: {
  thread: Thread;
  side: Side;
  messages: Messages;
  drafts: Drafts;
}) {
  const { members, messages, names, people } = thread;
  const clock = useClock();
  const now = new Date();
  const days = useMemo(
    () => daysOf(messages, clock ? dayKey : (at) => at.slice(0, 10)),
    [messages, clock],
  );
  const { show, viewer } = usePhotos(messages);
  const tileOf = ({ key }: Said, index: number) => {
    const file = key ? filesOf(key)?.[index] : undefined;
    return file && drafts.tiles[file.key];
  };
  // Tenants don't learn who has read what.
  const last = side === 'LANDLORD' ? messages.findLast((one) => one.side === side) : undefined;
  const fate = last && fateOf(people, last.number);
  // There is only one person it can be from.
  const known = side === 'LANDLORD' && people.length < 2;
  const edit = (one: Going) => {
    drop(one);
    drafts.change(members, ({ text, files }) => ({
      text: [one.text, text].filter(Boolean).join('\n'),
      files: [...one.files, ...files],
    }));
  };
  return (
    <>
      <div
        className={styles.log}
        role="log"
        aria-label={names.length ? `Messages with ${listText(names)}` : 'Messages'}
        tabIndex={0}
      >
        <div className={styles.flow}>
          {messages[0]?.number > 1 && <Earlier load={() => earlier(members)} />}
          {days.map(({ key, groups }) => (
            <Fragment key={key}>
              <h3 className={styles.day}>{clock ? dayOf(groups[0].said[0].at, now) : '\u00a0'}</h3>
              {groups.map(({ key, side: from, by, mine, said }) => (
                <Group
                  key={key}
                  said={said}
                  own={side === 'TENANT' ? mine : from === side}
                  name={mine || (known && from !== side) ? undefined : by}
                  tileOf={tileOf}
                  show={show}
                >
                  {fate &&
                    said.at(-1) === last &&
                    (fate.kept ? (
                      <MailNote {...fate.kept} />
                    ) : (
                      <span className={fate.bad ? styles.bad : undefined}>{fate.text}</span>
                    ))}
                </Group>
              ))}
            </Fragment>
          ))}
          {going
            .filter((one) => one.members === members)
            .map((one) => (
              <OnItsWay key={one.key} text={one.text} files={one.files} tiles={drafts.tiles}>
                {one.problem === undefined ? (
                  <p className={styles.under}>{one.sent ? timeOf(one.at) : 'Sending…'}</p>
                ) : (
                  <p className={styles.under} role="alert">
                    <span className={styles.bad}>{one.problem ?? 'Not sent'}</span>
                    <button
                      type="button"
                      className={look.text}
                      onClick={() => (one.problem === null ? again(one) : edit(one))}
                    >
                      {one.problem === null ? 'Try again' : 'Edit'}
                    </button>
                    <button type="button" className={look.text} onClick={() => drop(one)}>
                      Remove
                    </button>
                  </p>
                )}
              </OnItsWay>
            ))}
        </div>
      </div>
      {viewer}
    </>
  );
}

function Earlier({ load }: { load: () => Promise<void> }) {
  const [state, setState] = useState<'loading' | 'failed' | null>(null);
  return (
    <button
      type="button"
      className={cx(look.text, styles.earlier)}
      disabled={state === 'loading'}
      onClick={() => {
        setState('loading');
        load().then(
          () => setState(null),
          () => setState('failed'),
        );
      }}
    >
      {state === 'loading' ? 'Loading…' : state ? 'Try again' : 'Earlier'}
    </button>
  );
}
