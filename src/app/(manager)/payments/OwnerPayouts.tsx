'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useToday } from '@/components/look/day';
import { useClock } from '@/components/messages/when';
import { PayoutDialog } from '@/components/payments/PayoutDialog';
import { Badge, Button, ConfirmButton, Dots, Progress } from '@/components/ui';
import { cx } from '@/components/ui/cx';
import { monthName, shortDay } from '@/lib/homes/look';
import { formatUsd, type Cents, type PayoutPlan } from '@/lib/ledger/core';
import type { SentPayout } from '@/lib/ledger/payouts';
import { PAID_WITH } from '@/lib/ledger/statement';
import { localToday } from '@/lib/local-day';
import { runPayoutsAction } from './actions';
import styles from './payments.module.css';

export type OwnerPayout = Omit<PayoutPlan, 'idempotencyKey' | 'month'> & {
  propertyName: string;
  ownerName: string | null;
};

const monthLabel = (month: string) => `${monthName(month)} ${month.slice(0, 4)}`;
const total = (cents: Cents[]) => cents.reduce((sum, one) => sum + one, 0);

/** What the owners get of a month's rent, and what they have got of it already. */
export function OwnerPayouts({
  month,
  day,
  payouts,
  unsent,
  sent,
  sends,
  scope,
  filter,
}: {
  /** YYYY-MM */
  month: string;
  /** Today, as far as the server knows. */
  day: string;
  payouts: OwnerPayout[];
  unsent: { month: string; readyCents: Cents }[];
  sent: SentPayout[];
  /** Whether a provider sends them from here. Else the owners get theirs by hand, and it is kept here. */
  sends: boolean;
  /** What the page shows. */
  scope: { propertyId?: string; unitId?: string };
  filter: string;
}) {
  const [open, setOpen] = useState<{ payout?: SentPayout; propertyId?: string } | null>(null);
  const label = sends ? 'Send payouts' : 'Mark as sent';
  const ready = total(payouts.map(({ readyCents }) => readyCents));
  const paidOut = total(payouts.map(({ paidOutCents }) => paidOutCents));
  const kept = total(payouts.map(({ keptCents }) => keptCents));
  const rows = payouts.filter(
    ({ collectedCents, paidOutCents, keptCents }) => collectedCents || paidOutCents || keptCents,
  );
  const idle = payouts.filter((payout) => !rows.includes(payout));
  // One owner across every property: name them once in the header instead of on each row.
  const owners = new Set(rows.map(({ ownerName }) => ownerName));
  const soleOwner = owners.size === 1 ? [...owners][0] : null;
  // Of a single one the button above speaks already. Every amount stands on the same line.
  const several = rows.length > 1;
  const slots = several || sent.some(({ byHand }) => byHand);
  const hrefOf = (one: string) =>
    `/payments?${new URLSearchParams({
      month: one,
      ...(scope.propertyId ? { propertyId: scope.propertyId } : {}),
      ...(scope.unitId ? { unitId: scope.unitId } : {}),
    })}`;
  return (
    <section className="card" aria-labelledby="owner-payouts-heading">
      <div className={`card-header ${styles.payoutHead}`}>
        <div>
          <div className={styles.payoutTitle}>
            <h3 id="owner-payouts-heading">Owner payouts</h3>
            <Badge tone={ready ? 'warning' : 'success'}>
              {ready ? 'Ready to send' : 'On schedule'}
            </Badge>
          </div>
          <p className={styles.payoutTotal}>
            <Dots
              items={[
                `${formatUsd(ready)} ready`,
                paidOut > 0 && `${formatUsd(paidOut)} sent`,
                kept > 0 && `${formatUsd(kept)} kept`,
                soleOwner,
              ]}
            />
          </p>
        </div>
        <div className={styles.payoutActs}>
          {payouts.length > 0 && (
            <Button size="sm" onClick={() => setOpen({})}>
              Record payout
            </Button>
          )}
          <ConfirmButton
            label={label}
            size="sm"
            title={sends ? 'Send owner payouts?' : 'Mark owner payouts as sent?'}
            description={`Records ${formatUsd(ready)} in owner payouts for ${monthLabel(month)}.`}
            confirmLabel={label}
            tone="primary"
            disabled={!ready}
            action={runPayoutsAction}
            fields={{ month, filter, ...scope }}
          />
        </div>
      </div>
      {paidOut + kept > 0 && (
        <Progress
          value={Math.round(((paidOut + kept) / (paidOut + kept + ready)) * 100)}
          label="Owner payout share"
        />
      )}
      {unsent.length > 0 && (
        <ul className={styles.unsent} aria-label="Other months">
          {unsent.map((other) => (
            <li key={other.month}>
              <Link href={hrefOf(other.month)}>{monthLabel(other.month)}</Link>
              <span>{formatUsd(other.readyCents)} to send</span>
            </li>
          ))}
        </ul>
      )}
      {rows.length > 0 && (
        <ul className={styles.payouts} aria-label="Ready by property">
          {rows.map((payout) => {
            const { propertyId, propertyName, ownerName, collectedCents, readyCents } = payout;
            const gone = payout.paidOutCents + payout.keptCents > 0;
            const meta = [
              soleOwner ? null : (ownerName ?? 'No owner assigned'),
              gone && `${formatUsd(collectedCents)} collected`,
              payout.paidOutCents > 0 && `${formatUsd(payout.paidOutCents)} sent`,
              payout.keptCents > 0 && `${formatUsd(payout.keptCents)} kept`,
            ].filter(Boolean);
            return (
              <li key={propertyId}>
                <span>
                  <Link href={`/properties/${propertyId}`}>{propertyName}</Link>
                  {meta.length > 0 && (
                    <small>
                      <Dots items={meta} />
                    </small>
                  )}
                </span>
                <strong>{formatUsd(readyCents)}</strong>
                {slots && (
                  <span className={cx('row-end', styles.slot)}>
                    {several && readyCents > 0 && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Record payout for ${propertyName}`}
                        onClick={() => setOpen({ propertyId })}
                      >
                        Record
                      </Button>
                    )}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {idle.length > 0 && (
        <details className={styles.idle}>
          <summary>
            {idle.length} {idle.length === 1 ? 'property' : 'properties'} with nothing to send
          </summary>
          <ul>
            {idle.map(({ propertyId, propertyName }) => (
              <li key={propertyId}>
                <Link href={`/properties/${propertyId}`}>{propertyName}</Link>
              </li>
            ))}
          </ul>
        </details>
      )}
      {sent.length > 0 && (
        <div className={styles.recent}>
          <h4 id="sent-payouts">Sent</h4>
          <Sent payouts={sent} day={day} slots={slots} edit={(payout) => setOpen({ payout })} />
        </div>
      )}
      {open && (
        <PayoutDialog
          {...open}
          properties={payouts.map((payout) => ({
            id: payout.propertyId,
            name: payout.propertyName,
            ownerName: soleOwner ? null : payout.ownerName,
            leftCents: payout.collectedCents - payout.paidOutCents - payout.keptCents,
          }))}
          month={month}
          thisMonth={day.slice(0, 7)}
          elsewhere={(other) => ({ label: monthLabel(other), href: hrefOf(other) })}
          onClose={() => setOpen(null)}
        />
      )}
    </section>
  );
}

/** Each payout with its day and its way. Only what a manager wrote down can be changed. */
function Sent({
  payouts,
  day,
  slots,
  edit,
}: {
  payouts: SentPayout[];
  day: string;
  slots: boolean;
  edit: (payout: SentPayout) => void;
}) {
  const today = useToday(day);
  const known = useClock();
  const dayOf = ({ sentOn, recordedAt }: SentPayout) =>
    sentOn ?? (known ? localToday(new Date(recordedAt)) : recordedAt.slice(0, 10));
  return (
    <ul className={styles.payouts} aria-labelledby="sent-payouts">
      {payouts.map((payout) => {
        const { id, propertyName, amountCents, keptCents, paidWith, checkNumber, note } = payout;
        const sentOn = shortDay(dayOf(payout), today);
        return (
          <li key={id}>
            <span>
              <b>{propertyName}</b>
              <small>
                <Dots
                  items={[
                    sentOn,
                    paidWith && [PAID_WITH[paidWith], checkNumber].filter(Boolean).join(' '),
                    payout.status === 'pending' && 'On its way',
                    keptCents > 0 && `${formatUsd(keptCents)} kept`,
                    note,
                  ]}
                />
              </small>
            </span>
            {payout.status === 'failed' && <Badge tone="danger">Failed</Badge>}
            <strong>{formatUsd(amountCents)}</strong>
            {slots && (
              <span className={cx('row-end', styles.slot)}>
                {payout.byHand && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Edit payout for ${propertyName}, ${sentOn}`}
                    onClick={() => edit(payout)}
                  >
                    Edit
                  </Button>
                )}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
