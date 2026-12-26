'use client';

import { useEffect, useRef, useState } from 'react';
import look from '@/components/look/look.module.css';
import { Button } from '@/components/ui/Button';
import { cx } from '@/components/ui/cx';
import { useEarly } from '@/components/ui/early';
import type { AutopayHome, FirstPayment } from '@/lib/autopay/load';
import { DAYS_BEFORE, partOf } from '@/lib/autopay/plan';
import { agreement } from '@/lib/autopay/words';
import { cardFeeCents } from '@/lib/payments/card-fee';
import type { MethodOffer, SavedMethod, UnconfirmedMethod } from '@/lib/payments/methods';
import { formatUsd, parseAmountCents } from '@/lib/tenant-pay/core';
import { Fact, Facts } from '../../_components/Facts';
import styles from '../../tenant.module.css';
import { PayWith } from '../PayWith';

const daysText = (days: number) => (days ? `${days} ${days === 1 ? 'day' : 'days'}` : 'Due day');

/** With what, how much and how early, and what they agree to with that. */
export function AutopayForm({
  home: { unitId, on, people, rentCents, others },
  first,
  methods,
  unconfirmed,
  added,
  offer,
  back,
  feeRate,
  landlord,
}: {
  home: Pick<AutopayHome, 'unitId' | 'on' | 'people' | 'rentCents' | 'others'>;
  /** By how early it is taken, with its day in words. */
  first: (FirstPayment & { day: string })[];
  methods: SavedMethod[];
  unconfirmed: UnconfirmedMethod[];
  /** The one that they come back with. */
  added?: string;
  /** What they can add. */
  offer: MethodOffer;
  /** This page, to come back to with a new one. */
  back: string;
  /** What a credit card costs on top, in hundredths of a percent. */
  feeRate: number;
  landlord: string;
}) {
  const shareOf = others.all || !others.cents ? rentCents / people : rentCents - others.cents;
  const [methodId, setMethodId] = useState(added ?? on?.method.id);
  const [part, setPart] = useState(on ? on.shareCents !== null : others.all);
  const [amount, setAmount] = useState((Math.max(0, on?.shareCents ?? shareOf) / 100).toFixed(2));
  const [early, setEarly] = useState(on?.daysBefore ?? 0);
  const form = useRef<HTMLFormElement>(null);
  const sent = useRef(false);
  const [sending, setSending] = useState(false);
  useEarly(form, (data) => {
    if (data.has('paymentMethodId')) setMethodId(String(data.get('paymentMethodId')));
    setEarly(Number(data.get('early')));
    if (data.has('share')) setPart(data.get('share') === 'part');
    if (data.has('amount')) setAmount(String(data.get('amount')));
  });
  // Somebody who comes back with the browser's button can send again.
  useEffect(() => {
    const again = ({ persisted }: PageTransitionEvent) => {
      if (!persisted) return;
      sent.current = false;
      setSending(false);
    };
    window.addEventListener('pageshow', again);
    return () => window.removeEventListener('pageshow', again);
  }, []);

  const method = methods.find(({ id }) => id === methodId) ?? methods.at(0);
  const shareCents = part ? parseAmountCents(amount) : null;
  const valid = shareCents === null || (shareCents > 0 && shareCents <= rentCents);
  const next = first.find(({ daysBefore }) => daysBefore === early);
  const cents =
    next && valid
      ? shareCents === null
        ? next.cents
        : Math.min(partOf(shareCents, next.rentCents, next.monthlyCents), next.openCents)
      : 0;
  const feeCents = method ? cardFeeCents(method, cents, feeRate) : 0;
  const payWith = (
    <PayWith
      methods={methods}
      unconfirmed={unconfirmed}
      selected={method}
      onSelect={setMethodId}
      feeRate={feeRate}
      cents={cents || rentCents}
      offer={offer}
      back={back}
    />
  );
  // First they need something to pay with.
  if (!method && !on) return payWith;

  return (
    <form
      ref={form}
      className={styles.page}
      method="post"
      action="/pay/autopay/submit"
      aria-busy={sending}
      onSubmit={(event) => {
        if (sent.current) return event.preventDefault();
        sent.current = true;
        setSending(true);
      }}
    >
      <input type="hidden" name="home" value={unitId} />
      <input type="hidden" name="rent" value={rentCents} />
      {payWith}
      {people > 1 && (
        <section className={look.sec}>
          <h2 id="share">How much?</h2>
          {!others.all && (
            <div className={cx(styles.picks, styles.two)} role="radiogroup" aria-labelledby="share">
              {[false, true].map((some) => (
                <label key={String(some)} className={look.chip}>
                  <input
                    type="radio"
                    name="share"
                    value={some ? 'part' : 'all'}
                    checked={part === some}
                    onChange={() => setPart(some)}
                  />
                  {some ? 'A part' : others.cents ? 'The rest' : 'All of it'}
                </label>
              ))}
            </div>
          )}
          {others.all && <input type="hidden" name="share" value="part" />}
          {part && (
            <label className={cx('field', styles.said)}>
              <span className="field-label">Your part</span>
              <input
                name="amount"
                inputMode="decimal"
                autoComplete="off"
                aria-label="Your part"
                aria-invalid={!valid}
                aria-describedby={valid ? undefined : 'amount-error'}
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
              {!valid && (
                <span id="amount-error" className="field-error" role="alert">
                  Enter an amount from $0.01 to {formatUsd(rentCents)}.
                </span>
              )}
            </label>
          )}
        </section>
      )}
      <section className={look.sec}>
        <h2 id="early">How early?</h2>
        <div className={styles.picks} role="radiogroup" aria-labelledby="early">
          {DAYS_BEFORE.map((days) => (
            <label key={days} className={look.chip}>
              <input
                type="radio"
                name="early"
                value={days}
                checked={early === days}
                onChange={() => setEarly(days)}
              />
              {daysText(days)}
            </label>
          ))}
        </div>
      </section>
      <section className={look.sec}>
        {next && cents > 0 && (
          <Facts>
            <Fact name={on ? 'Next payment' : 'First payment'}>
              <b>{formatUsd(cents + feeCents)}</b> {next.day}
              {feeCents > 0 && <small>with the {formatUsd(feeCents)} card fee</small>}
            </Fact>
          </Facts>
        )}
        {valid && method && (
          <p className={cx(look.mute, styles.said)}>
            {agreement(landlord, {
              daysBefore: early,
              shareCents,
              upToCents: shareCents ?? rentCents,
              method,
              feeRate,
            })}
          </p>
        )}
      </section>
      <div className={cx(styles.foot, on && styles.both)}>
        <Button type="submit" variant="primary" block disabled={!valid || !method}>
          {on ? 'Save' : 'Turn on autopay'}
        </Button>
        {on && (
          <Button type="submit" name="stop" value="yes" block>
            Turn off
          </Button>
        )}
      </div>
    </form>
  );
}
