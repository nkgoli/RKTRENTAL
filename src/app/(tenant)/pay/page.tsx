import { leaseAgreements } from '@/components/lease-signing/LeaseAgreementList';
import { EmptyState } from '@/components/RouteStates';
import look from '@/components/look/look.module.css';
import { TENANT } from '@/components/shell/nav';
import { cx } from '@/components/ui/cx';
import { Dots } from '@/components/ui/Dots';
import { requireTenantRole } from '@/lib/auth/access';
import type { AutopayHome } from '@/lib/autopay/load';
import { autopayTerms, settingsPath } from '@/lib/autopay/words';
import { dueBy, startOfUtcDay, type RentPart } from '@/lib/ledger/core';
import { partText } from '@/lib/ledger/extras';
import { own } from '@/lib/own';
import { failureWords } from '@/lib/payments/failures';
import { askAboutMethods } from '@/lib/payments/methods';
import {
  autopayText,
  detailOf,
  formatUsd,
  loadTenantPayView,
  methodLabel,
  nameOf,
  nearDay,
  rentState,
  type TenantPayView,
} from '@/lib/tenant-pay';
import { Fact, Facts } from '../_components/Facts';
import { Besides, ONLINE_OFF, Payments, Rent, Section } from '../_components/parts';
import styles from '../tenant.module.css';
import { PayForm } from './PayForm';
import { PaymentNotice } from './PaymentNotice';
import { CONFIRM_LATER, Unconfirmed } from './Unconfirmed';

export const dynamic = 'force-dynamic';

type SearchParams = Promise<{
  notice?: string;
  /** To pay by hand what autopay would. */
  now?: string;
  /** The payment method that they come back with. */
  method?: string;
}>;

type Notice = { tone: 'success' | 'warning' | 'error'; text: string };
const notices: Record<string, Notice> = {
  'review-required': { tone: 'warning', text: 'Review and confirm your payment.' },
  paid: { tone: 'success', text: 'Payment received.' },
  pending: {
    tone: 'success',
    text: 'Bank payment started. It shows as paid once it clears.',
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
  'payment-failed': {
    tone: 'error',
    text: 'The payment could not be completed. Nothing was charged.',
  },
  'payment-unconfirmed': {
    tone: 'error',
    text: 'The bank hasn’t answered yet. See your receipts before you pay again.',
  },
  'invalid-amount': {
    tone: 'error',
    text: 'Enter an amount greater than zero and no more than the amount due.',
  },
  'invalid-method': {
    tone: 'error',
    text: 'That payment method can’t be used. Choose another one. Nothing was charged.',
  },
  unavailable: { tone: 'error', text: 'Online payments are off. Nothing was charged.' },
  'method-added': { tone: 'success', text: 'Payment method added.' },
  'method-confirm': { tone: 'success', text: CONFIRM_LATER },
  'method-failed': { tone: 'error', text: 'That payment method could not be added.' },
  'autopay-on': { tone: 'success', text: 'Autopay is on.' },
  'autopay-saved': { tone: 'success', text: 'Autopay saved.' },
  'autopay-off': { tone: 'success', text: 'Autopay is off.' },
};
/** Of a payment that failed, with what the bank said about it. */
function noticeFor(code: string): Notice | undefined {
  const reason = code.startsWith('failed-') && failureWords(code.slice('failed-'.length));
  return reason
    ? {
        tone: 'error',
        text: `The payment didn’t go through: ${reason}. Nothing was charged.`,
      }
    : own(notices, code);
}

/** "Rent $1,500 · Parking $50" */
const Parts = ({ parts }: { parts: RentPart[] }) => (
  <Dots items={parts.map((part) => partText(part, formatUsd))} />
);

/** What is asked for: how much, for what, and until when. */
function Due({ pay, now }: { pay: TenantPayView; now: Date }) {
  const { lines, totalDueCents, pendingCents, dueBy: by } = pay.amountDue;
  const day = (date: Date) => nearDay(date, now);
  const { mark } = rentState(pay, now);
  const [only] = lines;
  const fee = pay.lateFee && (pay.lateFee.automatic || pay.graceDays > 0) ? pay.lateFee : null;
  const feeFor = fee && lines.find(({ chargeId }) => chargeId === fee.chargeId);
  // Its own day says as much where nothing is added to it.
  const hasGrace = fee && !(feeFor && dueBy(feeFor) >= fee.after);
  const later =
    fee &&
    (startOfUtcDay(now) > fee.after
      ? hasGrace && `Grace period ended ${day(fee.after)}`
      : fee.automatic
        ? `${formatUsd(fee.cents)} late fee after ${day(fee.after)}`
        : hasGrace && `No late fee if paid by ${day(fee.after)}`);
  const autopay = pay.autopay.covers ? pay.autopay.next : [];
  // It is about the rent. Something else can be due before that.
  const first = lines.find(({ leftCents }) => leftCents > 0);
  const feeOf = fee && fee.chargeId !== first?.chargeId ? fee.chargeId : null;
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
      {!itemized && only?.parts && (
        <p>
          <Parts parts={only.parts} />
        </p>
      )}
      {by && <p>Due {day(by)}</p>}
      {later && !feeOf && <p>{later}</p>}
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
                  {line.parts && (
                    <small>
                      <Parts parts={line.parts} />
                    </small>
                  )}
                  {line.paidCents > 0 && <small>{formatUsd(line.paidCents)} paid</small>}
                  {by && dueBy(line) > by && dueBy(line) > startOfUtcDay(now) && (
                    <small>Due {day(dueBy(line))}</small>
                  )}
                  {feeOf && feeOf === line.chargeId && <small>{later}</small>}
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
      <Besides pay={pay} now={now} />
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

/** What they have saved, while there is nothing to pay. */
function PaymentMethods({ methods, unconfirmed }: TenantPayView) {
  const some = methods.length + unconfirmed.length > 0;
  return (
    <Section
      title="Payment methods"
      side={
        some ? (
          <a className={look.text} href={TENANT.methods} aria-label="Edit payment methods">
            Edit
          </a>
        ) : (
          <span className={look.mute}>None saved</span>
        )
      }
    >
      {methods.map((method) => (
        <p key={method.id} className={look.line}>
          <span>{nameOf(method)}</span>
          <span className={look.mute}>{detailOf(method)}</span>
        </p>
      ))}
      <Unconfirmed methods={unconfirmed} />
      {!some && (
        <a className={cx('btn btn-secondary', styles.wide)} href={TENANT.methods}>
          Add a payment method
        </a>
      )}
    </Section>
  );
}

export default async function TenantPayPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireTenantRole();
  const { notice: code = '', now: byHand, method } = await searchParams;
  const notice = noticeFor(code);
  const now = new Date();
  const { organizationId, tenantId } = session;
  // They can come from the page on which they confirm a bank account.
  if (tenantId) await askAboutMethods({ organizationId, tenantId });
  const loaded = tenantId ? await loadTenantPayView(organizationId, tenantId, now) : null;
  if (!loaded) {
    // The lease goes on for the others.
    const hasLeft = (await leaseAgreements(session)).some(({ left }) => left);
    return hasLeft ? (
      <EmptyState title="Nothing to pay" action="See your lease" href={TENANT.lease} />
    ) : (
      <EmptyState title="No active lease yet" action="Check again" href={TENANT.pay} />
    );
  }
  const { homes } = loaded.autopay;
  // All that is open, whoever would pay it.
  const view =
    byHand === undefined
      ? loaded
      : {
          ...loaded,
          amountDue: loaded.open,
          later: [],
          autopay: { ...loaded.autopay, next: [], covers: false },
        };
  const open = view.amountDue.totalDueCents > 0;
  const { online } = view;
  return (
    <>
      {notice && (
        <PaymentNotice
          tone={notice.tone}
          text={notice.text}
          code={code}
          toastText={
            ['paid', 'pending'].includes(code) && view.receipts[0]
              ? `Payment of ${formatUsd(view.receipts[0].amountCents + view.receipts[0].cardFeeCents)} submitted`
              : undefined
          }
        />
      )}
      {open ? (
        <Due pay={view} now={now} />
      ) : (
        <Rent pay={view} now={now}>
          {online && view.open.totalDueCents > 0 && (
            <a className="btn btn-secondary" href={`${TENANT.pay}?now=1`}>
              Pay now
            </a>
          )}
        </Rent>
      )}
      {!open && <Autopay homes={homes} />}
      {open && online && (
        <PayForm
          leaseId={view.leaseId}
          asked={view.asked}
          totalDueCents={view.open.totalDueCents}
          askedCents={view.amountDue.totalDueCents}
          feeRate={view.feeRate}
          methods={view.methods}
          unconfirmed={view.unconfirmed}
          added={method}
          offer={online}
          back={byHand === undefined ? TENANT.pay : `${TENANT.pay}?now=1`}
        />
      )}
      {open && !online && (
        <Section title="Pay with">
          <p className={styles.said}>{ONLINE_OFF}</p>
        </Section>
      )}
      {!open && online && !view.over && <PaymentMethods {...view} />}
      {open && <Autopay homes={homes} />}
      <Section
        id="receipts"
        title="Receipts"
        side={!view.receipts.length && <span className={look.mute}>None yet</span>}
      >
        {view.receipts.length > 0 && (
          <Payments
            receipts={view.receipts}
            detail={({ date, method: by, reason, cardFeeCents }) =>
              [
                date && nearDay(date, now),
                by,
                cardFeeCents > 0 && `${formatUsd(cardFeeCents)} card fee`,
                reason,
              ]
                .filter(Boolean)
                .join(' · ')
            }
          />
        )}
      </Section>
    </>
  );
}
