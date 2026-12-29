'use client';

import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useFormStatus } from 'react-dom';
import { signOutAction } from '@/app/(auth)/sign-out/actions';
import type { OwnDetails } from '@/lib/auth/own-details';
import styles from './account-menu.module.css';
import { useMember } from './member';
import { useAsked } from './section';
import { YourDetails } from './YourDetails';

function SignOutButton() {
  const { pending } = useFormStatus();
  return (
    <button className={styles.out} disabled={pending} aria-busy={pending}>
      {pending ? 'Signing out…' : 'Sign out'}
    </button>
  );
}

/** Where a link leads that opens somebody's own details. */
const DETAILS = '#your-details';

export function AccountMenu({
  initials,
  name,
  description,
  links = [],
  details,
  email = '',
  several,
  children,
}: {
  initials: string;
  name?: string;
  description?: string;
  /** The account's own pages. */
  links?: { label: string; href: string }[];
  /** What somebody on the team says about themselves. Nobody else can change it here. */
  details?: OwnDetails;
  /** What they sign in with. */
  email?: string;
  /** They have other accounts to go to. */
  several?: boolean;
  /** Settings of their own, above signing out. */
  children?: ReactNode;
}) {
  const { role } = useMember();
  const [open, setOpen] = useState(false);
  const [telling, setTelling] = useState(false);
  useAsked(
    DETAILS,
    useCallback(() => setTelling(true), []),
  );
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
          {details && (
            <button
              type="button"
              className={styles.details}
              onClick={() => {
                // This entry goes with the menu. The dialog gives the focus back to the trigger.
                trigger.current?.focus();
                setOpen(false);
                setTelling(true);
              }}
            >
              Your details {role === 'MANAGER' && !details.phone && <small>Add your phone</small>}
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
      {details && (
        <YourDetails
          {...{ details, email, several }}
          open={telling}
          close={() => {
            setTelling(false);
            // The same link opens them again.
            const { pathname, search, hash } = window.location;
            if (hash === DETAILS) window.history.replaceState(null, '', pathname + search);
          }}
        />
      )}
    </div>
  );
}
