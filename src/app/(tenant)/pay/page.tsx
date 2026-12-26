import { EmptyState } from '@/components/RouteStates';
import look from '@/components/look/look.module.css';
import { TENANT } from '@/components/shell/nav';
import { cx } from '@/components/ui/cx';
import { requireTenantRole } from '@/lib/auth/access';
import type { AutopayHome } from '@/lib/autopay/load';
import { autopayTerms, settingsPath } from '@/lib/autopay/words';
import { startOfUtcDay } from '@/lib/ledger/core';
import {
  autopayText,
  formatUsd,
  loadTenantPayView,
  methodLabel,
  nearDay,
  rentState,
  type TenantPayView,
} from '@/lib/tenant-pay';
import { Fact, Facts } from '../_components/Facts';
import { Payments, Rent, Section } from '../_components/parts';
import styles from '../tenant.module.css';
import { PaymentMethods, PayForm } from './PayForm';
import { PaymentNotice } from './PaymentNotice';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{
  notice?: string;
  /** To pay by hand what autopay would. */
  now?: string;
}>;

const notices: Record<string, { tone: 'success' | 'warning' | 'error'; text: string }> = {
  'review-required': { tone: 'warning', text: 'Review and confirm your payment.' },
  paid: { tone: 'success', text: 'Payment received.' },
  pending: {
    tone: 'success',
    text: 'Bank payment started. It shows as paid once it clears.',
  },
  'paid-not-saved': {
    tone: 'warning',
    text: 'Payment received. The payment method could not be saved.',
  },
  'pending-not-saved': {
    tone: 'warning',
    text: 'Bank payment started. The payment method could not be saved.',
  },
  'payment-duplicate': {
    tone: 'success',
    text: 'That payment was already recorded. You weren’t charged again.',
  },
  'nothing-due': { tone: 'warning', text: 'Nothing is left to pay. You weren’t charged.' },
  'amount-changed': {
    tone: 'warning',
    text: 'The amount due has changed since you opened the page. You weren’t charged.',
  },
  'card-declined': { tone: 'error', text: 'Your card was declined. Nothing was charged.' },
  'payment-failed': {
    tone: 'error',
    text: 'The payment could not be completed. Nothing was charged.',
  },
  'payment-unconfirmed': {
    tone: 'error',
    text: 'We could not confirm the payment. Check your receipts before you try again.',
  },
  'invalid-amount': {
    tone: 'error',
    text: 'Enter an amount greater than zero and no more than the amount due.',
  },
  'invalid-method': { tone: 'error', text: 'Choose bank transfer or card. Nothing was charged.' },
  'method-added': { tone: 'success', text: 'Payment method added.' },
  'method-failed': { tone: 'error', text: 'That payment method could not be added.' },
  'autopay-on': { tone: 'success', text: 'Autopay is on.' },
  'autopay-saved': { tone: 'success', text: 'Autopay saved.' },
  'autopay-off': { tone: 'success', text: 'Autopay is off.' },
};

/** What is asked for: how much, for what, and until when. */
function Due({ pay, now }: { pay: TenantPayView; now: Date }) {
  const { lines, totalDueCents, pendingCents, dueDate } = pay.amountDue;
  const day = (date: Date) => nearDay(date, now);
  const { mark } = rentState(pay, now);
  const [only] = lines;
  const fee = pay.lateFee && (pay.lateFee.automatic || pay.graceDays > 0) ? pay.lateFee : null;
  const later =
    fee &&
    (startOfUtcDay(now) > fee.after
      ? `Grace period ended ${day(fee.after)}`
      : fee.automatic
        ? `${formatUsd(fee.cents)} late fee after ${day(fee.after)}`
        : `No late fee if paid by ${day(fee.after)}`);
  const autopay = pay.autopay.covers ? pay.autopay.next : [];
  // It is about the rent. Something else can be due before that.
  const first = lines.find(({ leftCents }) => leftCents > 0);
  const own = fee && fee.chargeId !== first?.chargeId ? fee.chargeId : null;
  // One rent that nothing was paid on yet is said by the heading and the amount.
  const itemized =
    lines.length > 1 || pendingCents > 0 || only?.paidCents > 0 || autopay.length > 0;
  return (
    <section
      className={cx(styles.rent, styles.due)}
      // Green and blue say that nothing has to be done, and here something can be.
      data-mark={mark === 'paid' || mark === 'way' ? 'plain' : mark}
      aria-labelledby="due"
    >
      <h2 id="due">{lines.length === 1 ? only.label : 'Balance'}</h2>
      <p className={styles.sum}>{formatUsd(totalDueCents)}</p>
      {dueDate && <p>Due {day(dueDate)}</p>}
      {later && !own && <p>{later}</p>}
      {pay.autopay.failed && <p>Autopay didn&rsquo;t go through</p>}
      {!pay.autopay.covers &&
        pay.autopay.next.map((payment) => {
          const text = autopayText(payment, now);
          return <p key={text}>{text}</p>;
        })}
      {itemized && (
        <Facts>
          {lines.map((line, index) => (
            <Fact
              key={line.chargeId ?? index}
              name={
                <>
                  {line.label}
                  {line.paidCents > 0 && <small>{formatUsd(line.paidCents)} paid</small>}
                  {own && own === line.chargeId && <small>{later}</small>}
                </>
              }
            >
              {formatUsd(line.outstandingCents)}
            </Fact>
          ))}
          {pendingCents > 0 && <Fact name="On its way">−{formatUsd(pendingCents)}</Fact>}
          {autopay.map(({ who, on, cents }) => (
            <Fact
              key={`${who} ${on.getTime()}`}
              name={
                <>
                  {who ? `${who}’s autopay` : 'Autopay'}
                  <small>{on <= startOfUtcDay(now) ? 'Today' : day(on)}</small>
                </>
              }
            >
              −{formatUsd(cents)}
            </Fact>
          ))}
        </Facts>
      )}
      {pay.alsoDueCents > 0 && <p>Another {formatUsd(pay.alsoDueCents)} is due after this</p>}
    </section>
  );
}

/** Whether it is on, for each home they rent, and how. What it pays next is said above. */
function Autopay({ homes }: { homes: AutopayHome[] }) {
  const shown = homes.filter(({ on, first }) => on || first.length);
  if (!shown.length) return null;
  const several = shown.length > 1;
  return shown.map(({ unitId, name, on }) => {
    const href = settingsPath(unitId);
    const title = several ? `Autopay for ${name}` : 'Autopay';
    return (
      <Section
        key={unitId}
        title={title}
        side={
          on ? (
            <a className={look.text} href={href} aria-label={`Change ${title.toLowerCase()}`}>
              Change
            </a>
          ) : (
            <span className={look.mute}>Off</span>
          )
        }
      >
        {on && (
          <p className={look.line}>
            <span>{on.paused ? 'Paused' : on.next ? autopayTerms(on) : 'No rent to come'}</span>
            <span className={look.mute}>{methodLabel(on.method.type, on.method.last4)}</span>
          </p>
        )}
        {on?.wantedCents && on.next && (
          <a className={cx('btn btn-secondary', styles.wide)} href={href}>
            Raise to {formatUsd(on.wantedCents)}
          </a>
        )}
        {!on && (
          <a className={cx('btn btn-secondary', styles.wide)} href={href}>
            Set up autopay
          </a>
        )}
      </Section>
    );
  });
}

export default async function TenantPayPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireTenantRole();
  const { notice: code = '', now: byHand } = await searchParams;
  const notice = notices[code];
  const now = new Date();
  const loaded = session.tenantId
    ? await loadTenantPayView(session.organizationId, session.tenantId, now)
    : null;
  if (!loaded)
    return <EmptyState title="No active lease yet" action="Check again" href={TENANT.pay} />;
  const { homes } = loaded.autopay;
  // All that is open, whoever would pay it.
  const view =
    byHand === undefined
      ? loaded
      : {
          ...loaded,
          amountDue: loaded.open,
          autopay: { ...loaded.autopay, next: [], covers: false },
        };
  const open = view.amountDue.totalDueCents > 0;
  return (
    <>
      {notice && (
        <PaymentNotice
          tone={notice.tone}
          text={notice.text}
          code={code}
          toastText={
            ['paid', 'pending'].includes(code) && view.receipts[0]
              ? `Payment of ${formatUsd(view.receipts[0].amountCents)} submitted`
              : undefined
          }
        />
      )}
      {open ? (
        <Due pay={view} now={now} />
      ) : (
        <Rent pay={view} now={now}>
          {view.open.totalDueCents > 0 && (
            <a className="btn btn-secondary" href={`${TENANT.pay}?now=1`}>
              Pay now
            </a>
          )}
        </Rent>
      )}
      {!open && <Autopay homes={homes} />}
      {open ? (
        <PayForm
          leaseId={view.leaseId}
          asked={view.asked}
          totalDueCents={view.open.totalDueCents}
          askedCents={view.amountDue.totalDueCents}
          passFees={view.passFees}
          methods={view.methods}
        />
      ) : (
        !view.over && <PaymentMethods methods={view.methods} />
      )}
      {open && <Autopay homes={homes} />}
      <Section
        id="receipts"
        title="Receipts"
        side={!view.receipts.length && <span className={look.mute}>None yet</span>}
      >
        {view.receipts.length > 0 && (
          <Payments
            receipts={view.receipts}
            detail={({ date, method }) => [nearDay(date, now), method].filter(Boolean).join(' · ')}
          />
        )}
      </Section>
    </>
  );
}
