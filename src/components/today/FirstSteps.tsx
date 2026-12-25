'use client';

import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import { allHomes } from '@/lib/homes/look';
import type { Homes } from '@/lib/homes/types';
import look from '../look/look.module.css';
import { follow } from '../shell/go';
import { Icon, type IconKey } from '../shell/Icons';
import { cx } from '../ui/cx';
import styles from './today.module.css';

/** Where a landlord begins who has not rented out anything here yet. */
export function FirstSteps({ homes, rented }: { homes: Homes; rented: boolean }) {
  const id = useId();
  const all = allHomes(homes);
  // With one home it is known already which one it is about.
  const home = all.length === 1 ? all[0].id : '';
  const signed = `/properties?${home ? `home=${home}&form=tenants` : 'add=tenants'}`;
  return (
    <section className={styles.group} aria-labelledby={id}>
      <h2 id={id} className={look.mute}>
        First steps
      </h2>
      <ol>
        <Step icon="home" what="Your first home" done={all.length > 0}>
          <Link className="btn btn-primary" href="/properties/new?returnTo=/dashboard">
            Add a home
          </Link>
        </Step>
        <Step icon="tenants" what="Your tenants" done={rented} later={!all.length}>
          <a
            className="btn btn-primary"
            href={signed}
            onClick={(event) => void follow(event, signed)}
          >
            Add signed lease
          </a>
          <a className="btn btn-secondary" href={`/leases/new${home && `?unit=${home}`}`}>
            Write lease
          </a>
        </Step>
      </ol>
    </section>
  );
}

function Step({
  icon,
  what,
  done,
  later = false,
  children,
}: {
  icon: IconKey;
  what: string;
  done: boolean;
  /** Something else comes first. */
  later?: boolean;
  /** Its buttons. */
  children: ReactNode;
}) {
  return (
    <li className={styles.step}>
      <div className={look.open}>
        <span className={look.plate} data-mark={done ? 'paid' : later ? 'plain' : 'ink'}>
          <Icon name={icon} size={20} />
        </span>
        <b className={cx(later && look.mute)}>{what}</b>
      </div>
      {done ? (
        <span className={styles.done}>
          <Icon name="check" size={18} weight={2.2} />
          Done
        </span>
      ) : (
        !later && <div className={styles.ways}>{children}</div>
      )}
    </li>
  );
}
