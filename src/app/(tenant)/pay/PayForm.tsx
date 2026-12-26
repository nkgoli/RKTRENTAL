'use client';

import { useEffect, useRef, useState } from 'react';
import look from '@/components/look/look.module.css';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { useEarly } from '@/components/ui/early';
import { cardFeeCents, percent } from '@/lib/payments/card-fee';
import type { MethodOffer, SavedMethod, UnconfirmedMethod } from '@/lib/payments/methods';
import { detailOf, formatUsd, nameOf, parseAmountCents } from '@/lib/tenant-pay/core';
import { Fact, Facts } from '../_components/Facts';
import styles from '../tenant.module.css';
import { PayWith } from './PayWith';

export function PayForm({
  leaseId,
  asked,
  totalDueCents,
  askedCents = totalDueCents,
  feeRate,
  methods,
  unconfirmed,
  added,
  offer,
  back,
}: {
  leaseId: string;
  asked: string;
  /** The most that can be paid. */
  totalDueCents: number;
  /** What it starts with: less than that where the rest can wait, or autopay pays it. */
  askedCents?: number;
  /** What a credit card costs on top, in hundredths of a percent. */
  feeRate: number;
  methods: SavedMethod[];
  unconfirmed: UnconfirmedMethod[];
  /** The one that they come back with. */
  added?: string;
  /** What they can add. */
  offer: MethodOffer;
  /** This page, to come back to with a new one. */
  back: string;
}) {
  const [methodId, setMethodId] = useState(added);
  const [amount, setAmount] = useState((askedCents / 100).toFixed(2));
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submitted = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  useEarly(form, (early) => {
    if (early.has('paymentMethodId')) setMethodId(String(early.get('paymentMethodId')));
    setAmount(String(early.get('amount')));
  });
  const amountInput = useRef<HTMLInputElement>(null);
  const closeConfirmation = () => {
    if (submitted.current) return;
    setConfirming(false);
    requestAnimationFrame(() => document.getElementById('review-payment')?.focus());
  };
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      submitted.current = false;
      setSubmitting(false);
      setConfirming(false);
    };
    window.addEventListener('pageshow', restore);
    return () => window.removeEventListener('pageshow', restore);
  }, []);
  const selected = methods.find(({ id }) => id === methodId) ?? methods.at(0);
  const amountCents = parseAmountCents(amount);
  const amountValid = amountCents > 0 && amountCents <= totalDueCents;
  const feeCents = amountValid && selected ? cardFeeCents(selected, amountCents, feeRate) : 0;
  const chargedCents = amountCents + feeCents;
  const payWith = (
    <PayWith
      methods={methods}
      unconfirmed={unconfirmed}
      selected={selected}
      onSelect={(id) => {
        setMethodId(id);
        setConfirming(false);
      }}
      feeRate={feeRate}
      cents={amountValid ? amountCents : totalDueCents}
      offer={offer}
      back={back}
    />
  );
  // First they need something to pay with.
  if (!selected) return payWith;

  return (
    <form
      ref={form}
      action="/pay/submit"
      method="post"
      aria-busy={submitting}
      onSubmit={(event) => {
        if (submitted.current) {
          event.preventDefault();
          return;
        }
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        if (!confirming || !amountValid || submitter?.getAttribute('name') !== 'confirmPayment') {
          event.preventDefault();
          if (amountValid) setConfirming(true);
          else amountInput.current?.focus();
          return;
        }
        submitted.current = true;
        setSubmitting(true);
      }}
    >
      <input type="hidden" name="leaseId" value={leaseId} />
      <input type="hidden" name="asked" value={asked} />
      {confirming && <input type="hidden" name="confirmPayment" value="yes" />}
      {payWith}
      <section className={look.sec}>
        <label className="field">
          <span className="field-label">Amount</span>
          <input
            ref={amountInput}
            name="amount"
            inputMode="decimal"
            autoComplete="off"
            aria-label="Amount"
            aria-invalid={!amountValid}
            aria-describedby={
              [!amountValid && 'amount-error', feeCents > 0 && 'amount-total']
                .filter(Boolean)
                .join(' ') || undefined
            }
            value={amount}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                if (amountValid) setConfirming(true);
                else amountInput.current?.focus();
              }
            }}
            onChange={(event) => {
              setAmount(event.target.value);
              setConfirming(false);
            }}
          />
          {!amountValid && (
            <span id="amount-error" className="field-error" role="alert">
              Enter an amount from $0.01 to {formatUsd(totalDueCents)}.
            </span>
          )}
          {/* Only when the card fee (shown on the option above) makes the charge differ. */}
          {feeCents > 0 && (
            <span className="hint" id="amount-total">
              Total charged {formatUsd(chargedCents)}
            </span>
          )}
        </label>
      </section>
      <div className={styles.foot}>
        <Button
          id="review-payment"
          variant="primary"
          block
          disabled={!amountValid}
          onClick={() => setConfirming(true)}
        >
          Pay {amountValid && formatUsd(chargedCents)}
        </Button>
      </div>
      <Dialog
        open={confirming}
        onClose={closeConfirmation}
        title="Confirm payment"
        size="sm"
        footer={
          <>
            <Button data-autofocus disabled={submitting} onClick={closeConfirmation}>
              Cancel
            </Button>
            <Button
              type="submit"
              name="confirmPayment"
              value="yes"
              variant="primary"
              disabled={submitting}
              aria-busy={submitting}
            >
              {submitting ? 'Submitting payment…' : `Pay ${formatUsd(chargedCents)}`}
            </Button>
          </>
        }
      >
        <Facts>
          <Fact name="Pay with">
            {nameOf(selected)}
            <small>{detailOf(selected)}</small>
          </Fact>
          <Fact name="Amount">{formatUsd(amountCents)}</Fact>
          {feeCents > 0 && (
            <Fact name={`Card fee (${percent(feeRate)})`}>{formatUsd(feeCents)}</Fact>
          )}
          <Fact name="Total charged">
            <b>{formatUsd(chargedCents)}</b>
          </Fact>
        </Facts>
      </Dialog>
    </form>
  );
}
