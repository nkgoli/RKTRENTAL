'use client';

import { Fragment, useState, type ReactNode } from 'react';
import { piecesOf, type Said, type SentFile } from '@/lib/messages/core';
import { formatBytes } from '@/lib/properties/format';
import look from '../look/look.module.css';
import { Viewer, type Viewed } from '../look/Viewer';
import { Icon } from '../shell/Icons';
import { cx } from '../ui/cx';
import styles from './messages.module.css';
import type { Chosen } from './sending';
import { momentOf, timeOf, useClock } from './when';

const source = (id: string, small?: boolean) => `/api/files/${id}/preview${small ? '?small' : ''}`;

/** Every photo of some messages, over the whole screen. */
export function usePhotos(messages: readonly Said[]) {
  const [shown, setShown] = useState<string | null>(null);
  const clock = useClock();
  const now = new Date();
  const photos = messages.flatMap(({ by, mine, at, files }) =>
    files
      .filter(({ photo }) => photo)
      .map(({ id, name }): Viewed => ({
        id,
        // eslint-disable-next-line @next/next/no-img-element
        picture: <img src={source(id)} alt={name} />,
        about: (
          <>
            {mine ? 'You' : by}
            <small>{clock && momentOf(at, now)}</small>
          </>
        ),
        tool: (
          <a href={`/api/files/${id}/download`} aria-label={`Download ${name}`}>
            <Icon name="download" size={22} />
          </a>
        ),
      })),
  );
  const viewer = photos.length > 0 && (
    <Viewer photos={photos} start={shown} onClose={() => setShown(null)} />
  );
  return { show: setShown, viewer };
}

function Text({ children }: { children: string }) {
  return (
    <p className={styles.bubble}>
      {piecesOf(children).map(({ text, href }, index) =>
        href ? (
          <a key={index} href={href} target="_blank" rel="noopener noreferrer nofollow">
            {text}
          </a>
        ) : (
          text
        ),
      )}
    </p>
  );
}

const Photos = ({ children }: { children: ReactNode[] }) =>
  children.length > 0 && (
    <div className={cx(styles.photos, children.length > 1 && styles.several)}>{children}</div>
  );

const Paper = ({ name, size }: { name: string; size: number }) => (
  <>
    <Icon name="file" size={22} />
    <span>
      <b>{name}</b>
      <small>{formatBytes(size)}</small>
    </span>
  </>
);

function File({ file: { id, name, sizeBytes } }: { file: SentFile }) {
  const opens = name.toLowerCase().endsWith('.pdf');
  return (
    <a
      className={styles.paper}
      href={`/api/files/${id}/${opens ? 'preview' : 'download'}`}
      target={opens ? '_blank' : undefined}
      rel="noopener"
    >
      <Paper name={name} size={sizeBytes} />
    </a>
  );
}

/** What one person wrote without a break. */
export function Group({
  said,
  own,
  name,
  tileOf,
  show,
  children,
}: {
  said: readonly Said[];
  /** At the right: a tenant's own, and for the landlord what anybody on the team wrote. */
  own: boolean;
  /** Where it isn't clear who wrote it. */
  name?: string;
  /** What a photo looks like that was sent from here: nobody has to wait for it to come back. */
  tileOf?: (said: Said, index: number) => string | undefined;
  show: (photo: string) => void;
  /** Said behind the time. */
  children?: ReactNode;
}) {
  const clock = useClock();
  const { at, by, mine } = said.at(-1)!;
  return (
    <div className={cx(styles.group, own && styles.mine)}>
      <b className={name ? styles.name : 'sr-only'}>{name ?? (mine ? 'You' : by)}</b>
      {said.map((one) => (
        <Fragment key={one.id}>
          {one.everyoneAt && (
            <span className={styles.to}>
              <Icon name="homes" size={16} />
              Everyone at {one.everyoneAt}
            </span>
          )}
          {one.text && <Text>{one.text}</Text>}
          <Photos>
            {one.files.flatMap(({ id, name, photo }, index) =>
              photo ? (
                <button
                  key={id}
                  type="button"
                  className={styles.photo}
                  aria-label={`Open ${name}`}
                  onClick={() => show(id)}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={tileOf?.(one, index) ?? source(id, true)} alt="" loading="lazy" />
                </button>
              ) : (
                []
              ),
            )}
          </Photos>
          {one.files.map((file) => !file.photo && <File key={file.id} file={file} />)}
        </Fragment>
      ))}
      <p className={styles.under}>
        {/* Until the page knows the reader's clock, there is only room for it. */}
        <time dateTime={at}>{clock ? timeOf(at) : '\u00a0'}</time>
        {children && <span aria-hidden="true">·</span>}
        {children}
      </p>
    </div>
  );
}

/** One that is on its way, with what can be done when it got stuck. */
export function OnItsWay({
  text,
  files,
  tiles,
  children,
}: {
  text: string;
  files: readonly Chosen[];
  tiles: Record<string, string>;
  /** Said under it. */
  children: ReactNode;
}) {
  return (
    <div className={cx(styles.group, styles.mine)}>
      <b className="sr-only">You</b>
      {text && <Text>{text}</Text>}
      <Photos>
        {files.flatMap(({ key, photo }) =>
          photo ? (
            <span key={key} className={cx(styles.photo, !tiles[key] && look.wait)}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {tiles[key] && <img src={tiles[key]} alt="" />}
            </span>
          ) : (
            []
          ),
        )}
      </Photos>
      {files.map(
        ({ key, name, size, photo }) =>
          !photo && (
            <span key={key} className={styles.paper}>
              <Paper name={name} size={size} />
            </span>
          ),
      )}
      {children}
    </div>
  );
}
