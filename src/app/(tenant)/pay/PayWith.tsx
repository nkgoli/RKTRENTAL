'use client';

import {
  cardFeeCents,
  formatUsd,
  lastDigits,
  MOCK_TOKENS,
  type PayMethodType,
} from '@/lib/tenant-pay/core';
import type { SavedMethod } from '@/lib/tenant-pay/service';
import styles from '../tenant.module.css';
import { PayIcon } from './PayIcon';

/** A way to pay: one they have saved, or a new one. */
export type Option = {
  /** "saved:<id>", or the type and the provider's token: enough to find it again. */
  key: string;
  type: PayMethodType;
  title: string;
  detail: string;
  last4: string | null;
  token?: string;
  methodId?: string;
};

export const nameOf = (type: PayMethodType) => (type === 'card' ? 'Card' : 'Bank transfer (ACH)');

export function optionsOf(methods: SavedMethod[], passFees: boolean): Option[] {
  const saved = methods.map((method): Option => ({
    key: `saved:${method.id}`,
    type: method.type,
    title: nameOf(method.type),
    detail: [lastDigits(method.last4), 'Saved'].filter(Boolean).join(' · '),
    last4: method.last4,
    methodId: method.id,
  }));
  const added = (['ach', 'card'] as const).map((type): Option => {
    const { token, detail } = MOCK_TOKENS[type];
    const fee = type === 'card' ? (passFees ? '' : ' · No fee') : ' · No fee · 1–2 days';
    return {
      key: `${type}:${token}`,
      type,
      title: nameOf(type),
      detail: `${detail}${fee}`,
      last4: token.slice(-4),
      token,
    };
  });
  return [...saved, ...added];
}

/** Which of them to pay with. A card says what it costs on top. */
export function PayWith({
  options,
  selected,
  onSelect,
  labelledBy,
  passFees,
  cents,
}: {
  options: Option[];
  selected: Option;
  onSelect: (key: string) => void;
  labelledBy: string;
  passFees: boolean;
  /** What is paid with it. */
  cents: number;
}) {
  return (
    <fieldset className={styles.options} aria-labelledby={labelledBy}>
      {options.map(({ key, type, title, detail }) => (
        <label key={key} className={styles.option}>
          <input
            type="radio"
            name="pay-option"
            value={key}
            checked={selected.key === key}
            onChange={() => onSelect(key)}
          />
          <PayIcon name={type} />
          <span>
            <b>{title}</b>
            <small>
              {detail}
              {type === 'card' && passFees
                ? ` · +${formatUsd(cardFeeCents(cents, passFees))} fee (2.9%)`
                : ''}
            </small>
          </span>
        </label>
      ))}
    </fieldset>
  );
}
