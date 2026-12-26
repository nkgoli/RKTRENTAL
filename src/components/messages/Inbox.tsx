'use client';

import { useState, type MouseEvent, type ReactNode } from 'react';
import { firstName } from '@/lib/homes/look';
import { listText } from '@/lib/lease-create/format';
import {
  besidePlate,
  membersFrom,
  NOT_SENT,
  type Building,
  type Everyone,
  type Household,
  type Inbox,
  type People,
} from '@/lib/messages/core';
import { newId } from '@/lib/new-id';
import { callTo } from '@/lib/phone';
import { useAddress } from '../look/address';
import look from '../look/look.module.css';
import { MoreMenu, Panel } from '../look/Panel';
import { Icon } from '../shell/Icons';
import { cx } from '../ui/cx';
import { SearchInput } from '../ui/Forms';
import { Composer } from './Composer';
import { Conversation } from './Conversation';
import { Group, usePhotos } from './Group';
import styles from './messages.module.css';
import { post, useDrafts, type Drafts } from './sending';
import { useMessages, type Messages } from './useMessages';
import { dayOf, shortTime, useClock } from './when';

const ADDRESS = ['with', 'sent', 'new', 'everyone'] as const;
type Name = (typeof ADDRESS)[number];
/** One of them is open at a time. */
const only = (name?: Name, value = '1') =>
  Object.fromEntries(ADDRESS.map((one) => [one, one === name ? value : ''])) as Record<
    Name,
    string
  >;
const homes = (count: number) => (count === 1 ? '1 home' : `${count} homes`);

/** Opens something in place of what is open. */
type Go = (name: Name, value?: string) => void;
type Way = (name: Name, value?: string) => { href: string; onClick: (event: MouseEvent) => void };

/** What a landlord and their tenants write to each other: the conversations, and the open one. */
export function InboxView({ inbox, formKey }: { inbox: Inbox; formKey: string }) {
  const { values, open, show, close } = useAddress(ADDRESS);
  const { sent, everyone } = values;
  const members = membersFrom(values.with);
  const picking = Boolean(values.new);
  const messages = useMessages(inbox, {
    members: members || undefined,
    sent: sent || undefined,
    people: picking || Boolean(everyone),
  });
  const drafts = useDrafts();
  const go: Go = (name, value) =>
    (members || sent || picking || everyone ? show : open)(only(name, value));
  const way: Way = (name, value = '1') => ({
    href: `/inbox?${name}=${encodeURIComponent(value).replaceAll('%2C', ',')}`,
    onClick: (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      go(name, value);
    },
  });
  const shut = () => close(only());
  const { rows, notices } = messages;
  return (
    <div className={styles.body}>
      <div className={styles.list}>
        <header>
          <h1>Messages</h1>
          <a className="btn btn-secondary" {...way('new')}>
            New message
          </a>
        </header>
        {rows.length || notices.length ? (
          <List messages={messages} open={sent || members} way={way} />
        ) : (
          <p className={look.nil}>None yet</p>
        )}
      </div>
      {picking ? (
        <Pane key="new" title="New message" waits={!messages.people} back={shut}>
          {messages.people ? (
            <Picker people={messages.people} way={way} go={go} />
          ) : (
            <Loading messages={messages} />
          )}
        </Pane>
      ) : everyone ? (
        <ToEveryone
          key={everyone}
          id={everyone}
          messages={messages}
          drafts={drafts}
          formKey={formKey}
          back={shut}
          sent={(id) => show(only('sent', id))}
        />
      ) : sent ? (
        <Sent key={sent} id={sent} messages={messages} way={way} back={shut} />
      ) : members ? (
        <Talk
          key={members}
          members={members}
          messages={messages}
          drafts={drafts}
          formKey={formKey}
          way={way}
          back={shut}
        />
      ) : (
        <div className={styles.none} aria-hidden="true">
          <Icon name="mail" size={56} weight={1.2} />
        </div>
      )}
    </div>
  );
}

/** A home's number, or what stands for it. */
const Plate = ({ no, icon = 'home' }: { no?: string; icon?: 'home' | 'homes' | 'user' }) => (
  <span className={look.plate} data-mark="plain">
    {no || <Icon name={icon} size={20} />}
  </span>
);

/** The conversations and what went to whole buildings, the newest first. */
function List({
  messages: { rows, notices, more },
  open,
  way,
}: {
  messages: Messages;
  open: string;
  way: Way;
}) {
  const clock = useClock();
  const now = new Date();
  const by = (who: string | null, text: string) => (who ? `${who}: ${text}` : text);
  const lines = [
    ...rows.map((row) => ({
      key: row.members,
      link: way('with', row.members),
      at: row.at!,
      plate: <Plate no={row.no} icon={row.home ? 'home' : 'user'} />,
      title: row.names.join(', '),
      everyone: false,
      where: besidePlate(row.home ?? '', row.no),
      words: by(row.by, row.text),
      unread: row.unread,
    })),
    ...notices.map((notice) => ({
      key: notice.id,
      link: way('sent', notice.id),
      at: notice.at,
      plate: <Plate icon="homes" />,
      title: notice.building,
      everyone: true,
      where: '',
      words: by(notice.by, notice.text),
      unread: false,
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));
  return (
    <ul className={styles.rows}>
      {lines.map(({ key, link, at, plate, title, everyone, where, words, unread }) => (
        <li key={key}>
          <a
            className={styles.row}
            data-unread={unread || undefined}
            aria-current={open === key || undefined}
            {...link}
          >
            {plate}
            <span className={styles.who}>
              {everyone && <span className="sr-only">Everyone at </span>}
              <b>{title}</b>
              {where && ` ${where}`}
              {unread && <span className="sr-only"> (unread)</span>}
            </span>
            <time dateTime={at}>{clock && shortTime(at, now)}</time>
            <span className={styles.words}>{words}</span>
          </a>
        </li>
      ))}
      {more && (
        <li>
          <button type="button" className={cx(look.text, styles.more)} onClick={more}>
            More
          </button>
        </li>
      )}
    </ul>
  );
}

/** What is open beside the list. On a phone it covers it, and the arrow leads back to it. */
function Pane({
  title,
  under,
  tools,
  waits = false,
  back,
  children,
}: {
  title: string;
  under?: ReactNode;
  tools?: ReactNode;
  /** It is still being loaded. The keyboard goes to its field once there is one. */
  waits?: boolean;
  back: () => void;
  children: ReactNode;
}) {
  return (
    <Panel key={String(waits)} className={styles.pane} label={title} close={back}>
      <header className={styles.top}>
        <button
          type="button"
          className={cx(look.ghost, styles.back)}
          aria-label="Back"
          onClick={back}
        >
          <Icon name="left" size={22} weight={2} />
        </button>
        <div>
          <h2>{title}</h2>
          {under && <p>{under}</p>}
        </div>
        {tools}
      </header>
      {children}
    </Panel>
  );
}

function Loading({ messages: { failed, reload } }: { messages: Messages }) {
  if (failed)
    return (
      <p className={look.nil} role="alert">
        This couldn’t be loaded.{' '}
        <button type="button" className={look.text} onClick={() => void reload()}>
          Try again
        </button>
      </p>
    );
  return (
    <div className={styles.waits} role="status">
      <span className="sr-only">Loading…</span>
      <div className={look.wait} />
      <div className={look.wait} />
      <div className={look.wait} />
    </div>
  );
}

/** A conversation, and the next message in it. */
function Talk({
  members,
  messages,
  drafts,
  formKey,
  way,
  back,
}: {
  members: string;
  messages: Messages;
  drafts: Drafts;
  formKey: string;
  way: Way;
  back: () => void;
}) {
  const { threads, rows, gone } = messages;
  const thread = threads[members];
  if (!thread) {
    const names = rows.find((row) => row.members === members)?.names.join(', ');
    return (
      <Pane title={names ?? (gone ? 'Not found' : 'Message')} waits back={back}>
        {gone === members ? (
          <p className={look.nil}>
            {members.includes(',')
              ? 'These people don’t share a home.'
              : 'This isn’t one of your tenants.'}
          </p>
        ) : (
          <Loading messages={messages} />
        )}
      </Pane>
    );
  }
  const { home, people, names } = thread;
  const draft = drafts.draft(members);
  const calls = people.flatMap(({ id, name, phone }) => (phone ? { id, name, phone } : []));
  const several = people.length > 1;
  return (
    <Pane
      title={names.join(', ')}
      under={
        home && (
          <>
            <a href={`/properties?home=${home.unitId}`}>{home.name}</a>
            {home.left && ' · Moved out'}
          </>
        )
      }
      back={back}
      tools={
        <>
          {!several &&
            calls.map(({ id, name, phone }) => (
              <a
                key={id}
                className={cx('btn btn-secondary', look.square)}
                href={callTo(phone)}
                aria-label={`Call ${name}`}
              >
                <Icon name="phone" size={20} />
              </a>
            ))}
          <MoreMenu label={`More about ${listText(names)}`}>
            {thread.messages.some(({ side }) => side === 'TENANT') && (
              <li>
                <button type="button" onClick={() => void messages.keepUnread(members).then(back)}>
                  Mark as unread
                </button>
              </li>
            )}
            {several &&
              calls.map(({ id, name, phone }) => (
                <li key={`call ${id}`}>
                  <a href={callTo(phone)}>Call {firstName(name)}</a>
                </li>
              ))}
            {several &&
              people.map(({ id, name }) => (
                <li key={`only ${id}`}>
                  <a {...way('with', id)}>Only {firstName(name)}</a>
                </li>
              ))}
            {people.map(({ id, name }) => (
              <li key={id}>
                <a href={`/tenants/${id}`}>
                  {several ? `${firstName(name)}’s page` : 'Tenant’s page'}
                </a>
              </li>
            ))}
          </MoreMenu>
        </>
      }
    >
      <Conversation thread={thread} side="LANDLORD" messages={messages} drafts={drafts} />
      <Composer
        to={{ with: members }}
        name={`Message ${listText(people.map(({ name }) => firstName(name)))}`}
        formKey={formKey}
        drafts={drafts}
        place={members}
        send={() => {
          messages.send(members, draft);
          drafts.clear(members);
        }}
      >
        {people.map(
          ({ id, name, reach }) =>
            reach !== 'app' && (
              <p key={id} className={styles.note}>
                {reach === 'email'
                  ? `${firstName(name)} gets this by email${draft.files.length ? ', without the files' : ''}.`
                  : `${firstName(name)} has no login and won’t get this.`}{' '}
                <a className={look.text} href={`/tenants/${id}`}>
                  Invite
                </a>
              </p>
            ),
        )}
      </Composer>
    </Pane>
  );
}

const namesOf = ({ people }: Pick<Household, 'people'>) =>
  people.map(({ name }) => name).join(', ');

/** Everybody there is to write to, home by home. Typing leaves those it fits. */
function Picker({ people, way, go }: { people: People; way: Way; go: Go }) {
  const [typed, setTyped] = useState('');
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  const fits = (...texts: (string | null)[]) => {
    const text = texts.join(' ').toLowerCase();
    return words.every((word) => text.includes(word));
  };
  const buildings = people.buildings
    .map((building) => ({
      ...building,
      many: reachedIn(building).length > 1 && fits('everyone', building.name),
      homes: building.homes.filter((home) => fits(namesOf(home), home.home)),
    }))
    .filter(({ many, homes }) => many || homes.length);
  // Who has moved out is in nobody's way until they are looked for.
  const others = people.others.filter(
    (one) => (words.length || !people.buildings.length) && fits(namesOf(one), one.home),
  );
  const [first] = buildings;
  const home = first?.homes[0] ?? others[0];
  const best: [Name, string] | null = first?.many
    ? ['everyone', first.id]
    : home
      ? ['with', home.members]
      : null;
  const row = (
    key: string,
    link: ReturnType<Way>,
    plate: ReactNode,
    name: string,
    more?: string,
  ) => (
    <li key={key}>
      <a className={styles.pick} {...link}>
        {plate}
        <span>
          <b>{name}</b>
          {more && <small>{more}</small>}
        </span>
      </a>
    </li>
  );
  return (
    <>
      <form
        className={styles.search}
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
          if (words.length && best) go(...best);
        }}
      >
        <SearchInput
          placeholder="Name or home"
          value={typed}
          autoComplete="off"
          onChange={({ target }) => setTyped(target.value)}
        />
      </form>
      <div className={styles.scroll} tabIndex={0} role="group" aria-label="Tenants">
        {buildings.map((building) => (
          <section key={building.id}>
            <h3>{building.name}</h3>
            <ul>
              {building.many &&
                row(
                  building.id,
                  way('everyone', building.id),
                  <Plate icon="homes" />,
                  'Everyone',
                  homes(reachedIn(building).length),
                )}
              {building.homes.map((home) =>
                row(
                  `${home.home} ${home.members}`,
                  way('with', home.members),
                  <Plate no={home.no} />,
                  namesOf(home),
                ),
              )}
            </ul>
          </section>
        ))}
        {others.length > 0 && (
          <section>
            <h3>Others</h3>
            <ul>
              {others.map((one) =>
                row(
                  one.members,
                  way('with', one.members),
                  <Plate icon="user" />,
                  namesOf(one),
                  one.left ? `Moved out of ${one.home}` : undefined,
                ),
              )}
            </ul>
          </section>
        )}
        {!buildings.length && !others.length && (
          <p className={styles.nobody}>{words.length ? 'Nobody found' : 'No tenants yet'}</p>
        )}
      </div>
    </>
  );
}

/** The homes that a message to a whole building goes to. Who rents two of them gets it once. */
const reachedIn = ({ homes }: Pick<Building, 'homes'>): Household[] =>
  homes.filter(
    ({ living, members }, index) =>
      living && homes.findIndex((one) => one.living && one.members === members) === index,
  );

/** One message to every home of a building. */
function ToEveryone({
  id,
  messages,
  drafts,
  formKey,
  back,
  sent,
}: {
  id: string;
  messages: Messages;
  drafts: Drafts;
  formKey: string;
  back: () => void;
  sent: (id: string) => void;
}) {
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // Sent again after nobody knew what had become of it, it is still the same message.
  const [key, setKey] = useState(newId);
  const { people } = messages;
  const building = people?.buildings.find((one) => one.id === id);
  const reached = building ? reachedIn(building) : [];
  if (!building || !reached.length)
    return (
      <Pane title={building ? `Everyone at ${building.name}` : 'Everyone'} waits back={back}>
        {people ? (
          <p className={look.nil}>Nobody lives there right now.</p>
        ) : (
          <Loading messages={messages} />
        )}
      </Pane>
    );
  const place = `everyone ${id}`;
  const send = async () => {
    setPending(true);
    setProblem(null);
    const answer = await post({ building: id }, { ...drafts.draft(place), key });
    setPending(false);
    if ('id' in answer) {
      drafts.clear(place);
      return sent(answer.id);
    }
    // It wasn't taken as it was: what comes next is another one.
    if (answer.error) setKey(newId());
    setProblem(answer.error ?? NOT_SENT);
  };
  return (
    <Pane title={`Everyone at ${building.name}`} under={homes(reached.length)} back={back}>
      <div className={styles.scroll} tabIndex={0} role="group" aria-label="Homes">
        <ul>
          {reached.map((home) => (
            <li key={home.members} className={styles.pick}>
              <Plate no={home.no} />
              <span>
                <b>{namesOf(home)}</b>
              </span>
            </li>
          ))}
        </ul>
      </div>
      <Composer
        to={{ building: id }}
        name={`Message everyone at ${building.name}`}
        formKey={formKey}
        drafts={drafts}
        place={place}
        action={`Send to ${homes(reached.length)}`}
        pending={pending}
        problem={problem}
        careful
        send={() => void send()}
      />
    </Pane>
  );
}

/** What went to a whole building, and who has seen it. */
function Sent({
  id,
  messages,
  way,
  back,
}: {
  id: string;
  messages: Messages;
  way: Way;
  back: () => void;
}) {
  const { everyone, gone } = messages;
  if (everyone?.said.id !== id)
    return (
      <Pane title={gone === id ? 'Not found' : 'Message'} back={back}>
        {gone !== id && <Loading messages={messages} />}
      </Pane>
    );
  return <Seen everyone={everyone} way={way} back={back} />;
}

function Seen({
  everyone: { said, homes: all },
  way,
  back,
}: {
  everyone: Everyone;
  way: Way;
  back: () => void;
}) {
  const clock = useClock();
  const { show, viewer } = usePhotos([said]);
  const seen = all.filter((home) => home.seen).length;
  return (
    <Pane
      title={`Everyone at ${said.everyoneAt}`}
      under={`Seen by ${seen} of ${homes(all.length)}`}
      back={back}
    >
      <div className={styles.scroll} tabIndex={0} role="group" aria-label="Message">
        <div className={styles.flow}>
          <h3 className={styles.day}>{clock ? dayOf(said.at, new Date()) : '\u00a0'}</h3>
          <Group
            said={[{ ...said, everyoneAt: null }]}
            own
            name={said.mine ? undefined : said.by}
            show={show}
          />
        </div>
        <ul className={styles.homes}>
          {all.map(({ members, names, no, seen, reached }) => (
            <li key={members}>
              <a className={styles.pick} {...way('with', members)}>
                <Plate no={no} />
                <span>
                  <b>{names.join(', ')}</b>
                </span>
                {seen ? (
                  <span className={styles.seen}>
                    <Icon name="check" size={18} weight={2.2} />
                    Seen
                  </span>
                ) : (
                  <span className={reached ? look.mute : styles.bad}>
                    {reached ? 'Not yet' : 'Not delivered'}
                  </span>
                )}
              </a>
            </li>
          ))}
        </ul>
      </div>
      {viewer}
    </Pane>
  );
}
