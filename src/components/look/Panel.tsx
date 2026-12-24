'use client';

import { useEffect, useRef, type ReactNode } from 'react';
import { Icon } from '../shell/Icons';
import { cx } from '../ui/cx';
import styles from './look.module.css';

const PHONE = '(max-width: 900px)';

/**
 * Something opened beside a place. On a phone it covers the place, and everything under it is out of
 * reach until it is closed. Escape closes it.
 */
export function Panel({
  label,
  step,
  close,
  className,
  children,
}: {
  label: string;
  /** What it shows of its own: a form, for instance. */
  step?: string;
  close: () => void;
  className?: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const phone = window.matchMedia(PHONE);
    const behind: Element[] = [];
    const cover = () => {
      for (const element of behind.splice(0)) element.removeAttribute('inert');
      document.documentElement.style.overflow = phone.matches ? 'hidden' : '';
      if (!phone.matches || !root.current) return;
      // Everything beside it, and beside everything it is in. Messages are shown over it.
      for (
        let own: Element | null = root.current;
        own && own !== document.body;
        own = own.parentElement
      )
        for (const other of own.parentElement?.children ?? [])
          if (
            other !== own &&
            !other.hasAttribute('inert') &&
            !other.matches('script, style, [data-toasts]')
          ) {
            other.setAttribute('inert', '');
            behind.push(other);
          }
    };
    cover();
    phone.addEventListener('change', cover);
    return () => {
      phone.removeEventListener('change', cover);
      for (const element of behind) element.removeAttribute('inert');
      document.documentElement.style.overflow = '';
    };
  }, []);
  // Whatever is opened next starts at its top, with the keyboard in it.
  useEffect(() => {
    const box = inner.current!;
    box.scrollTo?.(0, 0);
    if (box.contains(document.activeElement)) return;
    // On a phone the keyboard would cover half of the form before anybody has read it.
    const field = window.matchMedia('(pointer: fine)').matches
      ? box.querySelector<HTMLElement>('form :is(input, textarea):not([type="hidden"])')
      : null;
    (field ?? box).focus({ preventScroll: true });
  }, [label, step]);
  useEffect(() => {
    const leave = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (document.querySelector('dialog[open]')) return;
      event.preventDefault();
      close();
    };
    document.addEventListener('keydown', leave);
    return () => document.removeEventListener('keydown', leave);
  }, [close]);
  return (
    <aside ref={root} className={cx(styles.panel, className)} aria-label={label}>
      <div className={styles.inner} ref={inner} tabIndex={-1}>
        {children}
      </div>
    </aside>
  );
}

/** The panel's head: a home's number or a name, what it belongs to, and where it stands. */
export function Door({
  title,
  word,
  mark,
  under,
  status,
  close,
}: {
  title: ReactNode;
  /** The title is a name, not a number. */
  word?: boolean;
  mark: string;
  under?: ReactNode;
  status?: ReactNode;
  /** Not for one that is always there. */
  close?: () => void;
}) {
  return (
    <header className={styles.door} data-mark={mark}>
      <h2 className={cx(styles.big, word && styles.word)}>{title}</h2>
      {close && (
        <button type="button" className={styles.x} aria-label="Close" onClick={close}>
          <Icon name="close" size={20} weight={2} />
        </button>
      )}
      {(under || status) && (
        <>
          <b>{under}</b>
          <b className={styles.num}>{status}</b>
        </>
      )}
    </header>
  );
}

/** More of what can be done, behind three dots. */
export function MoreMenu({
  label = 'More',
  className,
  children,
}: {
  label?: string;
  className?: string;
  /** Links and buttons, each in its own list item. */
  children: ReactNode;
}) {
  const root = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (root.current?.open && !root.current.contains(event.target as Node))
        root.current.open = false;
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, []);
  return (
    <details
      className={cx(styles.pop, className)}
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !root.current?.open) return;
        event.preventDefault();
        root.current.open = false;
        root.current.querySelector('summary')?.focus();
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          event.currentTarget.open = false;
      }}
    >
      <summary className={cx('btn btn-secondary', styles.square)} aria-label={label}>
        <Icon name="more" size={20} />
      </summary>
      <ul
        className={styles.menu}
        onClick={() => {
          root.current!.open = false;
          root.current!.querySelector('summary')?.focus();
        }}
      >
        {children}
      </ul>
    </details>
  );
}
