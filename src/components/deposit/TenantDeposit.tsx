'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { TenantDeposit as View } from '@/lib/deposits/load';
import { useAct } from '../look/act';
import { cx } from '../ui/cx';
import { LocalTime } from '../lease-document/LocalTime';
import { saveForwardingAction } from './actions';
import { Fact, Paid, Where } from './Deposit';
import styles from './deposit.module.css';
import { Sheet } from './Sheet';

/** What the tenants see of their deposit: where it should go, and later the statement. */
export function TenantDeposit({ view }: { view: View }) {
  const router = useRouter();
  const [act, pending] = useAct(() => router.refresh());
  const [typing, setTyping] = useState(false);
  const { leaseId, sent, address } = view;
  const done = () => setTyping(false);
  return (
    <div className={cx(styles.page, styles.flat)}>
      <div className={styles.body}>
        {sent && <Sheet statement={sent.statement} files={sent.files} sent />}
        <section className={styles.side} aria-label="Statement">
          {sent && (
            <dl>
              <Fact name="Sent">
                <LocalTime value={sent.on} dateOnly />
              </Fact>
              <Paid statement={sent.statement} />
            </dl>
          )}
          <Where
            title={sent ? 'Sent to' : 'Your new address'}
            address={address}
            label="Address"
            value={address}
            // Without one, it is the first thing to do here.
            typing={typing || (!sent && !address)}
            pending={pending}
            open={sent ? undefined : () => setTyping(true)}
            save={(text) => act(() => saveForwardingAction(leaseId, text), done)}
            cancel={typing ? done : undefined}
          />
          {sent?.letter && (
            <a
              className="btn btn-secondary"
              href={`/api/files/${sent.letter}/preview`}
              target="_blank"
              rel="noreferrer"
            >
              Letter
            </a>
          )}
        </section>
      </div>
    </div>
  );
}
