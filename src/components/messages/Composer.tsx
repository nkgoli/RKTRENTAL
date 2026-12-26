'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { FILE_ENDINGS, filesProblem, MESSAGE_LENGTH } from '@/lib/messages/core';
import { formatBytes } from '@/lib/properties/format';
import look from '../look/look.module.css';
import { Icon } from '../shell/Icons';
import { useEarly } from '../ui/early';
import { cx } from '../ui/cx';
import styles from './messages.module.css';
import { isEmpty, type Drafts } from './sending';

/**
 * Where a message is written. The form also works by itself, for whoever has written something before
 * the page's script is there.
 */
export function Composer({
  to,
  name,
  formKey,
  drafts,
  place,
  action = 'Send',
  pending,
  problem,
  careful,
  send,
  children,
}: {
  to: { with: string } | { building: string };
  /** What the field is called. */
  name: string;
  /** Made up by the server for a form that is sent by itself. */
  formKey: string;
  drafts: Drafts;
  /** Where the draft is kept. */
  place: string;
  /** On the button. */
  action?: string;
  pending?: boolean;
  problem?: string | null;
  /** It goes to many: only the button sends it. */
  careful?: boolean;
  send: () => void;
  /** Said above it. */
  children?: ReactNode;
}) {
  const form = useRef<HTMLFormElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const { text, files } = drafts.draft(place);
  const add = (more: readonly File[]) => {
    const fault = filesProblem([...files, ...more]);
    setWrong(fault);
    if (fault || !more.length) return;
    const chosen = drafts.choose(more);
    drafts.change(place, (draft) => ({ ...draft, files: [...draft.files, ...chosen] }));
  };
  useEarly(form, (early) => {
    const written = early.get('text');
    if (typeof written === 'string' && written)
      drafts.change(place, (draft) => ({ ...draft, text: written }));
    add(early.getAll('file').filter((one) => one instanceof File && one.size > 0) as File[]);
    form.current!.querySelector<HTMLInputElement>('[type="file"]')!.value = '';
  });
  // As tall as what is in it.
  useLayoutEffect(() => {
    const box = field.current!;
    box.style.height = 'auto';
    box.style.height = `${box.scrollHeight}px`;
  }, [text]);
  const go = () => {
    if (pending) return;
    if (isEmpty({ text, files })) return field.current!.focus();
    setWrong(null);
    send();
    field.current!.focus();
  };
  const said = wrong ?? problem;
  return (
    <form
      ref={form}
      className={cx(styles.compose, careful && styles.careful)}
      method="post"
      action="/api/messages"
      encType="multipart/form-data"
      onSubmit={(event) => {
        event.preventDefault();
        go();
      }}
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) event.preventDefault();
      }}
      onDrop={(event) => {
        if (!event.dataTransfer.files.length) return;
        event.preventDefault();
        add(Array.from(event.dataTransfer.files));
      }}
    >
      {children}
      {Object.entries({ ...to, key: formKey }).map(([field, value]) => (
        <input key={field} type="hidden" name={field} value={value} />
      ))}
      <div className={styles.box} data-focus="own">
        {files.length > 0 && (
          <ul className={styles.chosen}>
            {files.map(({ key, name, size, photo }) => (
              <li key={key} data-photo={photo || undefined}>
                {photo ? (
                  drafts.tiles[key] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={drafts.tiles[key]} alt={name} />
                  ) : (
                    <span className={look.wait} />
                  )
                ) : (
                  <>
                    <Icon name="file" size={20} />
                    <span>
                      <b>{name}</b>
                      <small>{formatBytes(size)}</small>
                    </span>
                  </>
                )}
                <button
                  type="button"
                  aria-label={`Remove ${name}`}
                  onClick={() => {
                    setWrong(null);
                    drafts.change(place, (draft) => ({
                      ...draft,
                      files: draft.files.filter((one) => one.key !== key),
                    }));
                    field.current!.focus();
                  }}
                >
                  <Icon name="close" size={14} weight={2.4} />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className={styles.line}>
          <textarea
            ref={field}
            name="text"
            rows={1}
            aria-label={name}
            placeholder={name}
            maxLength={MESSAGE_LENGTH}
            value={text}
            onChange={({ target }) =>
              drafts.change(place, (draft) => ({ ...draft, text: target.value }))
            }
            onPaste={(event) => {
              const { files, types } = event.clipboardData;
              // Text from a document or a sheet brings a picture of itself along.
              if (!files.length || types.includes('text/plain')) return;
              event.preventDefault();
              add(Array.from(files));
            }}
            onKeyDown={(event) => {
              if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
              // A phone's Enter begins a new line: there is no other key for it.
              if (careful || !window.matchMedia('(pointer: fine)').matches) return;
              event.preventDefault();
              go();
            }}
          />
          <label className={styles.attach}>
            <Icon name="clip" size={22} />
            <input
              type="file"
              name="file"
              aria-label="Attach files"
              accept={FILE_ENDINGS.join(',')}
              multiple
              onChange={({ target }) => {
                add(Array.from(target.files ?? []));
                // So that the same one can be chosen again after it was taken away.
                target.value = '';
              }}
            />
          </label>
          <button type="submit" className="btn btn-primary" aria-busy={pending || undefined}>
            {pending ? 'Sending…' : action}
          </button>
        </div>
      </div>
      {said && (
        <p className={cx(styles.note, styles.bad)} role="alert">
          {said}
        </p>
      )}
    </form>
  );
}
