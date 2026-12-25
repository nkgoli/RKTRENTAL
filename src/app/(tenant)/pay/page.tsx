import { EmptyState } from '@/components/RouteStates';
import look from '@/components/look/look.module.css';
import { TENANT } from '@/components/shell/nav';
import { Button } from '@/components/ui/Button';
import { cx } from '@/components/ui/cx';
import { Alert } from '@/components/ui/Feedback';
import { requireTenantRole } from '@/lib/auth/access';
import { graceEnd, isPastGrace } from '@/lib/ledger/core';
import {
  formatUsd,
  loadTenantPayView,
  nearDay,
  rentState,
  type TenantPayView,
} from '@/lib/tenant-pay';
import { Fact, Facts } from '../_components/Facts';
import { Payments, Rent, Section } from '../_components/parts';
import styles from '../tenant.module.css';
import { dismissAutopayAction } from './actions';
import { PaymentMethods, PayForm } from './PayForm';
import { PaymentNotice } from './PaymentNotice';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{ notice?: string }>;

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
};

/** What is asked for: how much, for what, and until when. */
function Due({ pay, now }: { pay: TenantPayView; now: Date }) {
  const { lines, totalDueCents, pendingCents, dueDate } = pay.amountDue;
  const day = (date: Date) => nearDay(date, now);
  const { mark } = rentState(pay, now);
  const [only] = lines;
  const grace =
    dueDate && !pay.over && pay.graceDays > 0 && pay.lateFeeCents > 0
      ? graceEnd(dueDate, pay.graceDays)
      : null;
  // One rent that nothing was paid on yet is said by the heading and the amount.
  const itemized = lines.length > 1 || pendingCents > 0 || only?.paidCents > 0;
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
      {dueDate && grace && (
        <p>
          {isPastGrace(dueDate, pay.graceDays, now)
            ? 'Grace period ended '
            : 'No late fee if paid by '}
          {day(grace)}
        </p>
      )}
      {itemized && (
        <Facts>
          {lines.map((line, index) => (
            <Fact
              key={line.chargeId ?? index}
              name={
                <>
                  {line.label}
                  {line.paidCents > 0 && <small>{formatUsd(line.paidCents)} paid</small>}
                </>
              }
            >
              {formatUsd(line.outstandingCents)}
            </Fact>
          ))}
          {pendingCents > 0 && <Fact name="On its way">−{formatUsd(pendingCents)}</Fact>}
        </Facts>
      )}
      {pay.alsoDueCents > 0 && <p>Another {formatUsd(pay.alsoDueCents)} is due after this</p>}
    </section>
  );
}

export default async function TenantPayPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireTenantRole();
  const { notice: code = '' } = await searchParams;
  const notice = notices[code];
  const now = new Date();
  const view = session.tenantId
    ? await loadTenantPayView(session.organizationId, session.tenantId, now)
    : null;
  if (!view)
    return <EmptyState title="No active lease yet" action="Check again" href={TENANT.pay} />;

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
      {view.hadAutopay && (
        <Alert tone="warning">
          <form action={dismissAutopayAction} className={styles.gone}>
            <p>Autopay isn&rsquo;t available. Please pay here each month.</p>
            <Button type="submit" variant="ghost" size="sm">
              Got it
            </Button>
          </form>
        </Alert>
      )}
      {open ? <Due pay={view} now={now} /> : <Rent pay={view} now={now} />}
      {open ? (
        <PayForm
          leaseId={view.leaseId}
          asked={view.asked}
          totalDueCents={view.amountDue.totalDueCents}
          passFees={view.passFees}
          methods={view.methods}
        />
      ) : (
        !view.over && <PaymentMethods methods={view.methods} />
      )}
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
