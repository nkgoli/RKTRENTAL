'use client';

import { useId } from 'react';
import look from '@/components/look/look.module.css';
import { TENANT } from '@/components/shell/nav';
import { cardFeeCents, percent, rateFor } from '@/lib/payments/card-fee';
import type { MethodOffer, SavedMethod, UnconfirmedMethod } from '@/lib/payments/methods';
import { detailOf, formatUsd, nameOf } from '@/lib/tenant-pay/core';
import styles from '../tenant.module.css';
import { AddMethods } from './AddMethods';
import { PayIcon } from './PayIcon';
import { Unconfirmed } from './Unconfirmed';

/** What to pay with. A credit card says what it costs on top. */
export function PayWith({
  methods,
  unconfirmed,
  selected,
  onSelect,
  feeRate,
  cents,
  offer,
  back,
}: {
  methods: SavedMethod[];
  unconfirmed: UnconfirmedMethod[];
  /** None while there is nothing to choose from. */
  selected: SavedMethod | undefined;
  onSelect: (id: string) => void;
  /** What a credit card costs on top, in hundredths of a percent. */
  feeRate: number;
  /** What is paid with it. */
  cents: number;
  offer: MethodOffer;
  /** This page, to come back to. */
  back: string;
}) {
  const title = useId();
  const more = methods.length + unconfirmed.length > 0;
  return (
    <section className={look.sec} aria-labelledby={title} id="payment-method">
      <div className={look.head}>
        <h2 id={title}>Pay with</h2>
        {more && (
          <a className={look.text} href={TENANT.methods} aria-label="Edit payment methods">
            Edit
          </a>
        )}
      </div>
      {methods.length > 0 && (
        <fieldset className={styles.options} aria-labelledby={title}>
          {methods.map((method) => (
            <label key={method.id} className={styles.option}>
              <input
                type="radio"
                name="paymentMethodId"
                value={method.id}
                checked={selected?.id === method.id}
                onChange={() => onSelect(method.id)}
              />
              <PayIcon name={method.type} />
              <span>
                <b>{nameOf(method)}</b>
                <small>
                  {[
                    detailOf(method),
                    rateFor(method, feeRate) > 0 &&
                      `+${formatUsd(cardFeeCents(method, cents, feeRate))} fee (${percent(feeRate)})`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <Unconfirmed methods={unconfirmed} />
      <AddMethods back={back} offer={offer} feeRate={feeRate} more={more} />
    </section>
  );
}
