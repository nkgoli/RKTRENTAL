'use client';

import Link from 'next/link';
import {
  setCardFeeAction,
  setCardsAction,
  setLateFeesAction,
} from '@/app/(manager)/payments/settings/actions';
import { SettingList } from '@/components/settings/Settings';
import { SwitchSetting } from '@/components/settings/SwitchSetting';
import { Avatar, Card, Table } from '@/components/ui';
import type { LeaseFee } from '@/lib/ledger/automatic-fees';
import { formatUsd } from '@/lib/ledger/core';
import { initials } from '@/lib/properties/format';
import { Away, OnlineSetting, tenants, type OnlineView } from './OnlineSetting';
import styles from './payment-settings.module.css';

const CARD_RULES = 'https://docs.stripe.com/payments/cards/surcharge';

/** How rent comes in, what the app does about it by itself, and what each lease says about that. */
export function PaymentSettings({
  online,
  cards,
  autopays,
  since,
  leases,
}: {
  online: OnlineView;
  cards: {
    /** Tenants can pay by card. */
    taken: boolean;
    /** They pay what a credit card costs. */
    fee: boolean;
    /** What that is where the landlord's homes are. */
    feeTerms: { allowed: boolean; text: string };
  };
  /** How many tenants have autopay on, and how many of them with a card. */
  autopays: { all: number; byCard: number };
  /** When late fees were switched on. */
  since: string | null;
  leases: LeaseFee[];
}) {
  return (
    <div className={styles.page}>
      <SettingList label="Payment settings">
        <OnlineSetting online={online} cards={cards.taken} autopays={autopays.all} />
        {online.state !== 'none' && (
          <SwitchSetting
            icon="card"
            mark="plain"
            name="Cards"
            when="Stripe keeps 2.9% + 30¢"
            on={cards.taken}
            save={setCardsAction}
            said={(on) => `Cards are ${on ? 'on' : 'off'}`}
            ask={
              autopays.byCard > 0 && {
                before: false,
                title: 'Turn off cards?',
                description: `Autopay stops for ${tenants(autopays.byCard)} who pay${
                  autopays.byCard === 1 ? 's' : ''
                } by card.`,
                confirmLabel: 'Turn off',
              }
            }
          />
        )}
        {online.state !== 'none' && cards.taken && (
          <SwitchSetting
            icon="money"
            mark="plain"
            name="Tenants pay the card fee"
            when={cards.feeTerms.text}
            on={cards.fee && cards.feeTerms.allowed}
            disabled={!cards.feeTerms.allowed}
            save={setCardFeeAction}
            said={(on) => `${on ? 'Tenants' : 'You'} pay the card fee`}
            ask={{
              before: true,
              title: 'Let tenants pay the card fee?',
              description: (
                <>
                  Visa asks for 30 days’ notice, given through Stripe, before you start.{' '}
                  <Away href={CARD_RULES}>Stripe’s rules for card fees</Away>
                </>
              ),
              confirmLabel: 'Turn on',
              tone: 'primary',
            }}
          />
        )}
        <SwitchSetting
          icon="money"
          mark="late"
          name="Automatic late fees"
          when="the day after the grace period"
          since={since}
          on={since !== null}
          save={setLateFeesAction}
          said={(on) => `Automatic late fees are ${on ? 'on' : 'off'}`}
        />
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
                  <Row key={lease.leaseId} {...lease} off={since !== null && lease.off} />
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

function Row({ leaseId, tenant, home, off, ...terms }: LeaseFee) {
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
          <Link className={`row-anchor ${styles.name}`} href={`/leases/${leaseId}?tab=payments`}>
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
        {off && leaseCents > 0 && <small>Not automatic</small>}
      </td>
    </tr>
  );
}
