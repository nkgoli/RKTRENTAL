'use client';

import { useId } from 'react';
import look from '@/components/look/look.module.css';
import { TENANT } from '@/components/shell/nav';
import type { SavedMethod } from '@/lib/payments/methods';
import { cardFeeCents, detailOf, formatUsd, nameOf } from '@/lib/tenant-pay/core';
import styles from '../tenant.module.css';
import { AddMethods } from './AddMethods';
import { PayIcon } from './PayIcon';

/** What to pay with. A card says what it costs on top. */
export function PayWith({
  methods,
  selected,
  onSelect,
  passFees,
  cents,
  bankTakes,
  back,
}: {
  methods: SavedMethod[];
  /** None while there is nothing to choose from. */
  selected: SavedMethod | undefined;
  onSelect: (id: string) => void;
  passFees: boolean;
  /** What is paid with it. */
  cents: number;
  bankTakes: string;
  /** This page, to come back to. */
  back: string;
}) {
  const title = useId();
  return (
    <section className={look.sec} aria-labelledby={title} id="payment-method">
      <div className={look.head}>
        <h2 id={title}>Pay with</h2>
        {methods.length > 0 && (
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
                <b>{nameOf(method.type)}</b>
                <small>
                  {[
                    detailOf(method),
                    method.type === 'card' &&
                      passFees &&
                      `+${formatUsd(cardFeeCents(cents, passFees))} fee (2.9%)`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </small>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      <AddMethods back={back} bankTakes={bankTakes} passFees={passFees} more={methods.length > 0} />
    </section>
  );
}
