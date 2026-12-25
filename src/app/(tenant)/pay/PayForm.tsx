'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import look from '@/components/look/look.module.css';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { useEarly } from '@/components/ui/early';
import { cardFeeCents, formatUsd, MOCK_TOKENS } from '@/lib/tenant-pay/core';
import type { SavedMethod } from '@/lib/tenant-pay/service';
import { Fact, Facts } from '../_components/Facts';
import styles from '../tenant.module.css';
import { addPaymentMethodAction } from './actions';
import { PayIcon } from './PayIcon';

function AddMethodButton({ type }: { type: 'ach' | 'card' }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" block disabled={pending}>
      {pending ? 'Adding…' : `Add ${type === 'ach' ? 'bank account' : 'card'}`}
    </Button>
  );
}

type Option = {
  key: string;
  type: 'card' | 'ach';
  title: string;
  detail: string;
  token?: string;
  methodId?: string;
};

const nameOf = (type: Option['type']) => (type === 'card' ? 'Card' : 'Bank transfer (ACH)');

function parseAmountCents(value: string): number {
  const cleaned = value.replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return 0;
  const [dollars, fraction = ''] = cleaned.split('.');
  return Number(dollars) * 100 + Number(fraction.padEnd(2, '0'));
}

export function PayForm({
  leaseId,
  asked,
  totalDueCents,
  passFees,
  methods,
}: {
  leaseId: string;
  asked: string;
  totalDueCents: number;
  passFees: boolean;
  methods: SavedMethod[];
}) {
  const options = useMemo<Option[]>(() => {
    const saved: Option[] = methods.map((m) => ({
      key: `saved:${m.id}`,
      type: m.type,
      title: nameOf(m.type),
      detail: `${m.label} · Saved`,
      methodId: m.id,
    }));
    const mock: Option[] = (['ach', 'card'] as const).map((type) => ({
      key: `mock:${type}`,
      type,
      title: nameOf(type),
      detail:
        type === 'card'
          ? `${MOCK_TOKENS[type].detail}${passFees ? '' : ' · No fee'}`
          : `${MOCK_TOKENS[type].detail} · No fee · 1–2 days`,
      token: MOCK_TOKENS[type].token,
    }));
    return [...saved, ...mock];
  }, [methods, passFees]);

  const [selectedKey, setSelectedKey] = useState(options[0].key);
  const [amount, setAmount] = useState((totalDueCents / 100).toFixed(2));
  const [adding, setAdding] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submitted = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  useEarly(form, (early) => {
    setSelectedKey(String(early.get('pay-option')));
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
  const selected = options.find((o) => o.key === selectedKey) ?? options[0];
  const amountCents = parseAmountCents(amount);
  const amountValid = amountCents > 0 && amountCents <= totalDueCents;
  const feeOf = (cents: number) => cardFeeCents(cents, passFees);
  const feeCents = amountValid && selected.type === 'card' ? feeOf(amountCents) : 0;
  const chargedCents = amountCents + feeCents;

  return (
    <>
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
        <input type="hidden" name="method" value={selected.type} />
        <input type="hidden" name="providerToken" value={selected.token ?? ''} />
        <input type="hidden" name="paymentMethodId" value={selected.methodId ?? ''} />
        <section className={look.sec} aria-labelledby="payment-method-title" id="payment-method">
          <div className={look.head}>
            <h2 id="payment-method-title">Pay with</h2>
            <button type="button" className={look.text} onClick={() => setAdding(true)}>
              Add a payment method
            </button>
          </div>
          <fieldset className={styles.options} aria-labelledby="payment-method-title">
            {options.map((option) => {
              const fee =
                option.type === 'card' && passFees
                  ? ` · +${formatUsd(feeOf(amountValid ? amountCents : totalDueCents))} fee (2.9%)`
                  : '';
              return (
                <label key={option.key} className={styles.option}>
                  <input
                    type="radio"
                    name="pay-option"
                    value={option.key}
                    checked={selectedKey === option.key}
                    onChange={() => {
                      setSelectedKey(option.key);
                      setConfirming(false);
                    }}
                  />
                  <PayIcon name={option.type} />
                  <span>
                    <b>{option.title}</b>
                    <small>
                      {option.detail}
                      {fee}
                    </small>
                  </span>
                </label>
              );
            })}
          </fieldset>
          {!selected.methodId && (
            <label className="check">
              <input type="checkbox" name="saveMethod" />
              Save this payment method
            </label>
          )}
        </section>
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
              {selected.title}
              <small>{selected.detail}</small>
            </Fact>
            <Fact name="Amount">{formatUsd(amountCents)}</Fact>
            {feeCents > 0 && <Fact name="Card fee (2.9%)">{formatUsd(feeCents)}</Fact>}
            <Fact name="Total charged">
              <b>{formatUsd(chargedCents)}</b>
            </Fact>
          </Facts>
        </Dialog>
      </form>
      <AddMethod open={adding} close={() => setAdding(false)} />
    </>
  );
}

/** What they have saved, while there is nothing to pay. */
export function PaymentMethods({ methods }: { methods: SavedMethod[] }) {
  const [adding, setAdding] = useState(false);
  return (
    <section className={look.sec} aria-labelledby="payment-method-title">
      <div className={look.head}>
        <h2 id="payment-method-title">Payment methods</h2>
        {!methods.length && <span className={look.mute}>None saved</span>}
      </div>
      {methods.map(({ id, type, label }) => (
        <p key={id} className={look.line}>
          <span>{nameOf(type)}</span>
          <span className={look.mute}>{label}</span>
        </p>
      ))}
      <Button className={styles.wide} onClick={() => setAdding(true)}>
        Add a payment method
      </Button>
      <AddMethod open={adding} close={() => setAdding(false)} />
    </section>
  );
}

/** Adds a method through the provider's hosted fields (mock tokens in this demo). */
function AddMethod({ open, close }: { open: boolean; close: () => void }) {
  return (
    <Dialog open={open} onClose={close} title="Add a payment method" size="sm">
      <div className={styles.choices}>
        {(['ach', 'card'] as const).map((type) => (
          <form key={type} action={addPaymentMethodAction}>
            <input type="hidden" name="method" value={type} />
            <input type="hidden" name="providerToken" value={MOCK_TOKENS[type].token} />
            <span className={styles.option}>
              <PayIcon name={type} />
              <span>
                <b>{nameOf(type)}</b>
                <small>{MOCK_TOKENS[type].detail}</small>
              </span>
            </span>
            <AddMethodButton type={type} />
          </form>
        ))}
      </div>
    </Dialog>
  );
}
