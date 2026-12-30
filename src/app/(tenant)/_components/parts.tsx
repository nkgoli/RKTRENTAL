import { Fragment, useId, type ReactNode } from 'react';
import { Parts } from '@/components/company/Letterhead';
import { Logo } from '@/components/company/Logo';
import type { leaseAgreements } from '@/components/lease-signing/LeaseAgreementList';
import look from '@/components/look/look.module.css';
import { TENANT } from '@/components/shell/nav';
import { cx } from '@/components/ui/cx';
import { addressParts } from '@/lib/company/core';
import { AT_NAME, conditionPath, progressText, type ConditionLine } from '@/lib/condition/core';
import { depositPath } from '@/lib/deposits/core';
import type { TenantDeposit } from '@/lib/deposits/load';
import { homeName } from '@/lib/homes/plan';
import { callTo } from '@/lib/phone';
import { dateIn } from '@/lib/reader-day';
import {
  autopayText,
  formatUsd,
  nearDay,
  rentState,
  type Receipt,
  type TenantPayView,
} from '@/lib/tenant-pay';
import type { Contact } from '@/lib/tenant-portal';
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

/** The company they rent from, and how to reach it. */
export function Company({ contact: { name, address, phone, email, logo } }: { contact: Contact }) {
  const heading = useId();
  return (
    <section className={look.sec} aria-labelledby={heading}>
      <div className={styles.sign}>
        <h2 id={heading}>{name}</h2>
        {logo && <Logo logo={logo} width={140} height={32} />}
      </div>
      {address && (
        <p className={styles.address}>
          <Parts parts={addressParts(address)} />
        </p>
      )}
      {(phone || email) && (
        <p className={styles.reach}>
          {phone && <a href={callTo(phone)}>{phone}</a>}
          {email && <a href={`mailto:${email}`}>{email}</a>}
        </p>
      )}
    </section>
  );
}

/** Who has to confirm it, too. */
export const LANDLORD = 'your landlord';

/** What stands where they would pay, while nobody takes payments for their lease. */
export const ONLINE_OFF = 'Online payments are off. Ask your property manager how to pay.';

/** The photos and notes of their move, for as long as there is something to do about them. */
export function Conditions({ lines }: { lines: readonly ConditionLine[] }) {
  return lines
    .filter(({ due, progress }) => {
      if (progress?.closed) return false;
      return due || Boolean(progress?.confirmed.LANDLORD && !progress.confirmed.TENANT);
    })
    .map((line) => {
      const { at, progress } = line;
      const title = `${AT_NAME[at]} condition`;
      const href = conditionPath('TENANT', line);
      const state = <span className={look.mute}>{progressText(progress, 'TENANT', LANDLORD)}</span>;
      // Their part is done.
      if (progress?.confirmed.TENANT)
        return (
          <Section
            key={at}
            title={title}
            side={
              <a className={look.text} href={href} aria-label={`Open the ${title.toLowerCase()}`}>
                Open
              </a>
            }
          >
            <p className={look.line}>{state}</p>
          </Section>
        );
      return (
        <Section key={at} title={title} side={state}>
          <a className={cx('btn btn-secondary', styles.wide)} href={href}>
            {progress?.confirmed.LANDLORD ? 'Review' : 'Add photos'}
          </a>
        </Section>
      );
    });
}

/** Where their deposit should go, and later what became of it. */
export function Deposit({
  deposit,
  now,
  zone,
}: {
  deposit: TenantDeposit;
  now: Date;
  zone?: string;
}) {
  const { leaseId, sent, address } = deposit;
  const href = depositPath('TENANT', leaseId);
  if (!sent && !address)
    return (
      <Section title="Deposit">
        <a className={cx('btn btn-secondary', styles.wide)} href={href}>
          Add your new address
        </a>
      </Section>
    );
  const { back = 0, short = 0 } = sent?.statement ?? {};
  return (
    <Section
      title="Deposit"
      side={
        <a className={look.text} href={href} aria-label="Open the deposit">
          Open
        </a>
      }
    >
      <p className={look.line}>
        {sent ? (
          <>
            <span>
              {short
                ? `${formatUsd(short)} still owed`
                : back
                  ? `${formatUsd(back)} returned`
                  : 'Settled'}
            </span>
            <span className={look.mute}>
              {nearDay(sent.day ? new Date(sent.day) : dateIn(zone, new Date(sent.on)), now)}
            </span>
          </>
        ) : (
          <span className={look.mute}>Goes to {address!.replaceAll('\n', ', ')}</span>
        )}
      </p>
    </Section>
  );
}

/** What is due besides what is asked for. */
export const Besides = ({ pay, now }: { pay: TenantPayView; now: Date }) => (
  <>
    {pay.later.map(({ dueDate, cents }) => (
      <p key={dueDate.getTime()}>
        Another {formatUsd(cents)} is due {nearDay(dueDate, now)}
      </p>
    ))}
    {pay.alsoDueCents > 0 && <p>Another {formatUsd(pay.alsoDueCents)} is due after this</p>}
  </>
);

/** How they stand with the rent, and the button to pay it where there is something to pay. */
export function Rent({
  pay,
  now,
  zone,
  link = false,
  children,
}: {
  pay: TenantPayView;
  now: Date;
  zone?: string;
  link?: boolean;
  /** Something to do about it, where nothing has to be paid. */
  children?: ReactNode;
}) {
  const state = rentState(pay, now, zone);
  const { pendingCents, totalDueCents } = pay.amountDue;
  // All of it is on its way, and that is said above.
  const sent = state.mark === 'way' && !totalDueCents;
  return (
    <section className={styles.rent} data-mark={state.mark} aria-labelledby="rent">
      <h2 id="rent">{state.title}</h2>
      {state.line && <p>{state.line}</p>}
      {pay.autopay.failed && <p>Autopay didn&rsquo;t go through</p>}
      {pendingCents > 0 && !sent && <p>{formatUsd(pendingCents)} is on its way</p>}
      {!sent &&
        pay.autopay.next.map((payment) => {
          const text = autopayText(payment, now);
          return <p key={text}>{text}</p>;
        })}
      <Besides pay={pay} now={now} />
      {link && state.pay && (
        <a className="btn btn-primary" href={TENANT.pay}>
          {state.pay}
        </a>
      )}
      {children}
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
  /** What to say under each, and under what went back of it. */
  detail?: (
    paid: Pick<Receipt, 'cardFeeCents' | 'method' | 'reason'> & { date: Date | null },
  ) => string;
}) {
  if (!receipts.length) return <p className={cx(look.line, look.mute)}>None yet</p>;
  return (
    <ul className={styles.rows}>
      {receipts.map((receipt, index) => (
        <Fragment key={receipt.paymentId ?? index}>
          <li className={look.line}>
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
          {/* Alone, "Refunded" says it already. */}
          {(detail || receipt.status !== 'REFUNDED' ? receipt.refunds : []).map((refund, at) => (
            <li key={at} className={look.line}>
              <span>
                Refund
                {detail && <small>{detail(refund)}</small>}
              </span>
              <span>−{formatUsd(refund.amountCents)}</span>
            </li>
          ))}
        </Fragment>
      ))}
    </ul>
  );
}
