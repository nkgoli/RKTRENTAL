'use client';

import { Children, useId, useState, type MouseEvent, type ReactNode } from 'react';
import {
  AT_NAME,
  NOTE_LENGTH,
  ROOM_LENGTH,
  type At,
  type Entry,
  type Room as RoomData,
} from '@/lib/condition/core';
import { MAX_FILE_BYTES } from '@/lib/storage/types';
import { LocalTime } from '../lease-document/LocalTime';
import type { Act } from '../look/act';
import look from '../look/look.module.css';
import { MoreMenu } from '../look/Panel';
import { Words } from '../look/Words';
import { beginning } from '../look/WrittenMenu';
import { Icon } from '../shell/Icons';
import { RowMenu } from '../ui';
import { cx } from '../ui/cx';
import { Dots } from '../ui/Dots';
import { addNoteAction, moveRoomAction, removeRoomAction, renameRoomAction } from './actions';
import styles from './condition.module.css';
import type { useUploads, Waiting } from './uploads';

/** With these alone a phone turns its photos into one of them. */
const TYPES = ['image/jpeg', 'image/png'];

export const photoSrc = (id: string, small = false) =>
  `/api/files/${id}/preview${small ? '?small' : ''}`;

export type Uploads = ReturnType<typeof useUploads>;

/** Takes photos, or lets somebody choose those they have. */
function AddPhotos({
  room,
  add,
  refused,
}: {
  room: string;
  add: (files: File[]) => void;
  refused: (problem: string) => void;
}) {
  return (
    <label className={cx('btn btn-secondary', styles.tool)}>
      <Icon name="camera" size={22} />
      <span>Photo</span>
      <input
        type="file"
        aria-label={`Add photos of ${room}`}
        accept={TYPES.join(',')}
        multiple
        onChange={(event) => {
          const chosen = Array.from(event.target.files ?? []);
          const known = chosen.filter(({ type }) => TYPES.includes(type));
          const fits = known.filter(({ size }) => size <= MAX_FILE_BYTES);
          refused(
            known.length < chosen.length
              ? 'Choose photos as JPG or PNG.'
              : fits.length < known.length
                ? 'A photo can have up to 25 MB.'
                : '',
          );
          if (fits.length) add(fits);
          // So that the same photo can be chosen again after it was taken away.
          event.target.value = '';
        }}
      />
    </label>
  );
}

/** One that is still being sent, or couldn't be. */
function Sending({ photo, uploads }: { photo: Waiting; uploads: Uploads }) {
  const { key, tile, failed } = photo;
  return (
    <li className={styles.sending} data-failed={failed || undefined}>
      {tile ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={tile} alt="" />
      ) : (
        <span className={look.wait} />
      )}
      {failed ? (
        <>
          <button type="button" onClick={() => uploads.again(key)}>
            <Icon name="repeat" size={20} />
            Try again
          </button>
          <button
            type="button"
            className={styles.off}
            aria-label="Leave this photo out"
            onClick={() => uploads.drop(key)}
          >
            <Icon name="close" size={16} weight={2} />
          </button>
        </>
      ) : (
        <span className="sr-only">Sending…</span>
      )}
    </li>
  );
}

function Shots({
  name,
  entries,
  tiles,
  open,
  children,
}: {
  /** What they show: "Kitchen, move-in". */
  name: string;
  entries: Entry[];
  tiles: Record<string, string>;
  open: (photo: string) => void;
  children?: ReactNode;
}) {
  const photos = entries.flatMap(({ photo }) => photo ?? []);
  if (!photos.length && !Children.count(children)) return null;
  const press = (event: MouseEvent, photo: string) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    open(photo);
  };
  return (
    <ul className={styles.shots}>
      {photos.map((photo, index) => (
        <li key={photo}>
          <a
            href={photoSrc(photo)}
            aria-label={`${name}, photo ${index + 1}`}
            onClick={(event) => press(event, photo)}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={tiles[photo] ?? photoSrc(photo, true)} alt="" loading="lazy" />
          </a>
        </li>
      ))}
      {children}
    </ul>
  );
}

/** What somebody wants to do with a photo or a note of their own. */
export type Doing = 'edit' | 'move' | 'remove';

function Notes({
  entries,
  ask,
  alone,
}: {
  entries: Entry[];
  /** Missing where nothing can be changed. */
  ask?: (what: Doing, entry: Entry) => void;
  /** There is no other room it could go to. */
  alone?: boolean;
}) {
  const notes = entries.filter(({ text }) => text !== null);
  if (!notes.length) return null;
  return (
    <ul className={styles.notes}>
      {notes.map((note) => {
        const { id, text, by, on, edited, mine } = note;
        return (
          <li key={id}>
            <p>
              {text}
              <small>
                <Dots
                  items={[
                    <>
                      {by}, <LocalTime value={on} dateOnly />
                    </>,
                    edited && (
                      <>
                        Edited <LocalTime value={edited} dateOnly />
                      </>
                    ),
                  ]}
                />
              </small>
            </p>
            {mine && ask && (
              <RowMenu label={`More for “${beginning(text!)}”`} closes className={styles.more}>
                <button type="button" onClick={() => ask('edit', note)}>
                  Edit
                </button>
                {!alone && (
                  <button type="button" onClick={() => ask('move', note)}>
                    Move
                  </button>
                )}
                <button type="button" className="danger" onClick={() => ask('remove', note)}>
                  Remove
                </button>
              </RowMenu>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** Where a room stands on the page. */
export const roomId = (id: string) => `room-${id}`;

/** One room: what it was like then, where they are leaving, and what it is like now. */
export function Room({
  room,
  at,
  open,
  first,
  last,
  uploads,
  view,
  ask,
  act,
  pending,
}: {
  room: RoomData;
  at: At;
  /** It can still be changed. */
  open: boolean;
  /** Nothing stands above or below it. */
  first: boolean;
  last: boolean;
  uploads: Uploads;
  view: (photo: string) => void;
  ask: (what: Doing, entry: Entry) => void;
  act: Act;
  pending: boolean;
}) {
  const heading = useId();
  const [typing, setTyping] = useState<'name' | 'note' | null>(null);
  const [problem, setProblem] = useState('');
  const { id, name, entries, before } = room;
  const there = (photo: string | null) =>
    photo !== null && entries.some((entry) => entry.photo === photo);
  const waiting = uploads.waiting.filter((photo) => photo.roomId === id && !there(photo.id));
  const full = entries.length + waiting.length > 0;
  const typed = () => setTyping(null);
  const shots = (when: At, these: Entry[], children?: ReactNode) => (
    <Shots
      name={`${name}, ${AT_NAME[when].toLowerCase()}`}
      entries={these}
      tiles={uploads.tiles}
      open={view}
    >
      {children}
    </Shots>
  );
  const now = (
    <>
      {shots(
        at,
        entries,
        waiting.map((photo) => <Sending key={photo.key} photo={photo} uploads={uploads} />),
      )}
      <Notes entries={entries} ask={open ? ask : undefined} alone={first && last} />
    </>
  );
  const nothing = <p className={look.mute}>Nothing added</p>;
  const step = (way: 'up' | 'down', stuck: boolean) => (
    <li>
      <button
        type="button"
        disabled={pending || stuck}
        onClick={() => act(() => moveRoomAction(id, way))}
      >
        Move {way}
      </button>
    </li>
  );
  return (
    <section className={styles.room} aria-labelledby={heading} id={roomId(id)} tabIndex={-1}>
      <div className={styles.head}>
        <h2 id={heading}>{name}</h2>
        {open && (
          <div className={styles.tools}>
            <AddPhotos room={name} add={(files) => uploads.add(id, files)} refused={setProblem} />
            <button
              type="button"
              className={cx('btn btn-secondary', styles.tool)}
              aria-label={`Add a note about ${name}`}
              onClick={() => setTyping('note')}
            >
              <Icon name="pen" size={20} />
              <span>Note</span>
            </button>
            <MoreMenu label={`More for ${name}`}>
              <li>
                <button type="button" onClick={() => setTyping('name')}>
                  Rename
                </button>
              </li>
              {step('up', first)}
              {step('down', last)}
              <li>
                <button
                  type="button"
                  disabled={pending || full}
                  onClick={() => act(() => removeRoomAction(id))}
                >
                  Remove
                  {full && <small>Not empty</small>}
                </button>
              </li>
            </MoreMenu>
          </div>
        )}
      </div>
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {typing === 'name' && (
        <Words
          className={styles.words}
          label="Name"
          value={name}
          maxLength={ROOM_LENGTH}
          pending={pending}
          save={(text) => act(() => renameRoomAction(id, text), typed)}
          cancel={typed}
        />
      )}
      {at === 'MOVE_IN' ? (
        <>
          {now}
          {!open && !full && nothing}
        </>
      ) : (
        (before.length > 0 || full) && (
          <div className={styles.both}>
            <div>
              <h3>{AT_NAME.MOVE_IN}</h3>
              {before.length ? (
                <>
                  {shots('MOVE_IN', before)}
                  <Notes entries={before} />
                </>
              ) : (
                nothing
              )}
            </div>
            <div>
              <h3>{AT_NAME.MOVE_OUT}</h3>
              {full ? now : nothing}
            </div>
          </div>
        )
      )}
      {typing === 'note' && (
        <Words
          className={styles.words}
          label="Note"
          lines={3}
          maxLength={NOTE_LENGTH}
          pending={pending}
          save={(text) => act(() => addNoteAction(id, text), typed)}
          cancel={typed}
        />
      )}
    </section>
  );
}
