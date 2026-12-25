'use client';

import Link from 'next/link';
import { useOptimistic, useTransition } from 'react';
import { setLateFeesAction } from '@/app/(manager)/payments/settings/actions';
import { Setting, SettingList } from '@/components/settings/Settings';
import { Avatar, Card, Switch, Table, useToast } from '@/components/ui';
import type { LeaseFee } from '@/lib/ledger/automatic-fees';
import { formatUsd } from '@/lib/ledger/core';
import { initials } from '@/lib/properties/format';
import styles from './payment-settings.module.css';

/** What the app does about rent by itself, and what each lease says about it. */
export function PaymentSettings({
  since,
  leases,
}: {
  /** When late fees were switched on. */
  since: string | null;
  leases: LeaseFee[];
}) {
  const toast = useToast();
  const [on, change] = useOptimistic(since !== null);
  const [, start] = useTransition();
  const turn = (next: boolean) =>
    start(async () => {
      change(next);
      try {
        const { problem } = await setLateFeesAction(next);
        if (problem) toast.error(problem);
        else toast.success(`Automatic late fees are ${next ? 'on' : 'off'}`);
      } catch {
        toast.error('That was not saved. Try again.');
      }
    });

  return (
    <div className={styles.page}>
      <SettingList label="Payment settings">
        <Setting
          icon="money"
          mark="late"
          name="Automatic late fees"
          when="the day after the grace period"
          since={since}
        >
          <Switch on={on} label="Automatic late fees" onChange={turn} />
        </Setting>
      </SettingList>

      {leases.length > 0 && (
        <section className={styles.leases} aria-labelledby="lease-fees">
          <h2 id="lease-fees">Late fees by lease</h2>
          <Card flush>
            <Table mobile="cards">
              <thead>
                <tr>
                  <th scope="col">Tenant</th>
                  <th scope="col">Home</th>
                  <th scope="col">Grace period</th>
                  <th scope="col" className="num">
                    Late fee
                  </th>
                </tr>
              </thead>
              <tbody>
                {leases.map((lease) => (
                  <Row key={lease.leaseId} {...lease} />
                ))}
              </tbody>
            </Table>
          </Card>
        </section>
      )}
    </div>
  );
}

const days = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`;

function Row({ leaseId, tenant, home, ...terms }: LeaseFee) {
  const { leaseGraceDays, cents, leaseCents } = terms;
  // What the law says about it only matters where there is a fee.
  const graceDays = leaseCents > 0 ? terms.graceDays : leaseGraceDays;
  return (
    <tr className="row-link">
      <th scope="row" data-cell="title">
        <span className="cell-main">
          <span aria-hidden="true">
            <Avatar initials={initials(tenant)} size="sm" />
          </span>
          <Link className={`row-anchor ${styles.name}`} href={`/leases/${leaseId}`}>
            {tenant}
          </Link>
        </span>
      </th>
      <td data-cell="meta">{home}</td>
      <td data-cell="amount" className={styles.grace}>
        {days(graceDays)}
        <span className={styles.word}> of grace</span>
        {graceDays !== leaseGraceDays && <small>{leaseGraceDays} in the lease</small>}
      </td>
      <td data-cell="status" className={`num ${styles.fee}`}>
        {leaseCents > 0 ? formatUsd(cents) : <span className="muted">None</span>}
        {cents !== leaseCents && <small>{formatUsd(leaseCents)} in the lease</small>}
      </td>
    </tr>
  );
}
