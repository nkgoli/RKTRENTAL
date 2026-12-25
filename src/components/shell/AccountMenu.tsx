'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { signOutAction } from '@/app/(auth)/sign-out/actions';
import styles from './account-menu.module.css';
import { YourPhone } from './YourPhone';

function SignOutButton() {
  const { pending } = useFormStatus();
  return (
    <button className={styles.out} disabled={pending} aria-busy={pending}>
      {pending ? 'Signing out…' : 'Sign out'}
    </button>
  );
}

export function AccountMenu({
  initials,
  name,
  description,
  links = [],
  phone,
  several,
  children,
}: {
  initials: string;
  name?: string;
  description?: string;
  /** The account's own pages. */
  links?: { label: string; href: string }[];
  /** A manager's number for their tenants. Nobody else has one. */
  phone?: string | null;
  /** They have other accounts to go to. */
  several?: boolean;
  /** Settings of their own, above signing out. */
  children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [phoning, setPhoning] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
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
      className={styles.root}
      ref={root}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          setOpen(false);
          trigger.current?.focus();
        }
      }}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label={`Account menu · ${initials}`}
        aria-expanded={open}
        className={styles.trigger}
        onClick={() => setOpen(!open)}
      >
        {initials}
      </button>
      {open && (
        <div className={styles.panel}>
          <div className={styles.identity}>
            <strong>{name ?? 'Your account'}</strong>
            {description && <small>{description}</small>}
          </div>
          {links.length > 0 && (
            <ul className={styles.links}>
              {links.map(({ label, href }) => (
                <li key={href}>
                  <a href={href}>{label}</a>
                </li>
              ))}
            </ul>
          )}
          {children}
          {phone !== undefined && (
            <button
              type="button"
              className={styles.phone}
              onClick={() => {
                // This entry goes with the menu. The dialog gives the focus back to the trigger.
                trigger.current?.focus();
                setOpen(false);
                setPhoning(true);
              }}
            >
              Your phone <small>{phone ?? 'Add'}</small>
            </button>
          )}
          {several && (
            <a className={styles.out} href="/accounts">
              Switch account
            </a>
          )}
          <form action={signOutAction}>
            <SignOutButton />
          </form>
        </div>
      )}
      {phone !== undefined && (
        <YourPhone phone={phone} open={phoning} close={() => setPhoning(false)} />
      )}
    </div>
  );
}
