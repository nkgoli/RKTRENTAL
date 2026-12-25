import { useId, type ReactNode } from 'react';
import type { leaseAgreements } from '@/components/lease-signing/LeaseAgreementList';
import look from '@/components/look/look.module.css';
import { TENANT } from '@/components/shell/nav';
import { cx } from '@/components/ui/cx';
import { homeName } from '@/lib/homes/plan';
import { formatUsd, nearDay, rentState, type Receipt, type TenantPayView } from '@/lib/tenant-pay';
import styles from '../tenant.module.css';

/** A part of a page, with what goes beside its heading. */
export function Section({
  id,
  title,
  side,
  children,
}: {
  id?: string;
  title: string;
  side?: ReactNode;
  children?: ReactNode;
}) {
  const heading = useId();
  return (
    <section id={id} className={look.sec} aria-labelledby={heading}>
      <div className={look.head}>
        <h2 id={heading}>{title}</h2>
        {side}
      </div>
      {children}
    </section>
  );
}

/** How they stand with the rent, and the button to pay it where there is something to pay. */
export function Rent({
  pay,
  now,
  link = false,
}: {
  pay: TenantPayView;
  now: Date;
  link?: boolean;
}) {
  const state = rentState(pay, now);
  const { pendingCents, totalDueCents } = pay.amountDue;
  return (
    <section className={styles.rent} data-mark={state.mark} aria-labelledby="rent">
      <h2 id="rent">{state.title}</h2>
      {state.line && <p>{state.line}</p>}
      {/* A part of it: all of it is said above. */}
      {pendingCents > 0 && totalDueCents > 0 && <p>{formatUsd(pendingCents)} is on its way</p>}
      {pay.alsoDueCents > 0 && <p>Another {formatUsd(pay.alsoDueCents)} is due after this</p>}
      {pay.hadAutopay && link && <p>Autopay isn&rsquo;t available.</p>}
      {link && state.pay && (
        <a className="btn btn-primary" href={TENANT.pay}>
          {state.pay}
        </a>
      )}
    </section>
  );
}

/** The leases that were sent out and aren't signed by everyone yet. */
export function ToSign({
  rows,
  now,
}: {
  rows: Awaited<ReturnType<typeof leaseAgreements>>;
  now: Date;
}) {
  return rows.map(({ lease, state }) => (
    <Section
      key={lease.id}
      title={state?.mine ? 'Lease to sign' : 'New lease'}
      side={
        <span className={look.mute}>
          {state?.mine ? `Starts ${nearDay(lease.startDate, now)}` : state?.label}
        </span>
      }
    >
      <p className={look.line}>{homeName(lease.unit)}</p>
      {state?.action && (
        <a
          className={cx('btn', state.mine ? 'btn-primary' : 'btn-secondary', styles.wide)}
          href={`/sign/leases/${lease.id}`}
        >
          {state.mine ? 'Review and sign' : 'View the lease'}
        </a>
      )}
    </Section>
  ));
}

/** What was paid, named after what it was for. Only what isn't plainly paid says more. */
export function Payments({
  receipts,
  detail,
}: {
  receipts: Receipt[];
  /** What to say under each. */
  detail?: (receipt: Receipt) => string;
}) {
  if (!receipts.length) return <p className={cx(look.line, look.mute)}>None yet</p>;
  return (
    <ul className={styles.rows}>
      {receipts.map((receipt, index) => (
        <li key={receipt.paymentId ?? index} className={look.line}>
          <span>
            {receipt.label}
            {detail && <small>{detail(receipt)}</small>}
          </span>
          <span>
            {receipt.status !== 'SUCCEEDED' && (
              <span className={look.mute}>{receipt.statusLabel} </span>
            )}
            {formatUsd(receipt.amountCents)}
          </span>
        </li>
      ))}
    </ul>
  );
}
