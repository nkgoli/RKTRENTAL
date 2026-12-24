'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { cx } from '../ui/cx';
import { follow } from './go';
import { Icon } from './Icons';
import { ADD } from './nav';
import styles from './shell.module.css';

/** Payment, repair, cost, lease or home, from every page. */
export function AddMenu({ phone }: { phone?: boolean }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  return (
    <div
      className={styles.add}
      ref={root}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        event.preventDefault();
        setOpen(false);
        trigger.current?.focus();
      }}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        className={cx(phone ? styles.plus : 'btn btn-primary')}
        aria-label={phone ? 'Add' : undefined}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        <Icon name="plus" size={phone ? 22 : 18} weight={2.2} />
        {!phone && 'Add'}
      </button>
      {open && (
        <ul className={styles.menu} id={id}>
          {ADD.map(({ key, label, href, icon }) => (
            <li key={key}>
              <a
                href={href}
                onClick={(event) => {
                  if (!follow(event, href)) setOpen(false);
                }}
              >
                <Icon name={icon} size={18} />
                {label}
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
