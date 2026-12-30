'use client';

import type { ReactNode } from 'react';
import { mayOpen } from '@/lib/auth/areas';
import type { Books } from '@/lib/money/books';
import { signed } from '@/lib/money/look';
import type { MortgageView } from '@/lib/mortgages/view';
import {
  historyOf,
  owedFor,
  standingOf,
  standingTogether,
  worthOn,
  type Amount,
} from '@/lib/worth/core';
import type { ValueRow } from '@/lib/worth/service';
import { amountText, gainText } from '@/lib/worth/view';
import { Latest } from '../look/Latest';
import look from '../look/look.module.css';
import { useMember } from '../shell/member';
import { cx } from '../ui/cx';
import type { MoneyForm } from './MoneyPanel';
import styles from './money.module.css';

/** What it is worth by now, how much of that is theirs, and what it was worth before. */
export function Value({
  books,
  one,
  loans,
  setForm,
}: {
  books: Books[];
  one?: Books;
  loans: MortgageView[];
  setForm: (form: MoneyForm) => void;
}) {
  const who = useMember();
  const { valueCents, owedCents, equityCents, known } = standingTogether(
    books.map((book) => {
      const its = loans.filter(({ propertyId }) => propertyId === book.id);
      const owed = its.map((loan) => loan.owedCents);
      return standingOf(worthOn(book), owedFor(owed, book.purchase));
    }),
  );
  // Where the price is changed, by those who can.
  const at = one && `/properties/${one.id}/edit`;
  const priceAt = at && mayOpen(who, at) ? at : undefined;
  const row = (amount: Amount<ValueRow>) => {
    const { value, cents } = amount;
    const { title, about } = amountText(amount);
    const details = [about, !value && gainText(amount, valueCents)].filter(Boolean).join(' · ');
    return (
      <Row
        key={value?.id ?? 'price'}
        href={value ? undefined : priceAt}
        edit={value && (() => setForm({ kind: 'value', entry: value }))}
      >
        <b>{title}</b>
        <span>{signed(cents)}</span>
        {details && <small>{details}</small>}
      </Row>
    );
  };
  const [latest, ...earlier] = one ? historyOf(one).reverse().map(row) : [];
  if (priceAt && !one!.purchase.purchasePriceCents)
    earlier.push(
      <Row key="price" href={priceAt}>
        <b>Purchase price</b>
        <span>Add</span>
      </Row>,
    );
  // Without its amount and rate nobody can tell what is still owed.
  const vague = owedCents === null && loans.find((loan) => loan.owedCents === null);
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Value</h2>
        <button
          type="button"
          className={look.text}
          aria-label="Add value"
          onClick={() => setForm({ kind: 'value' })}
        >
          Add
        </button>
      </div>
      {latest && <ul className={styles.entries}>{latest}</ul>}
      {!one && valueCents !== null && (
        <div className={look.line}>
          <span>{known < books.length ? `${known} of ${books.length}` : known} properties</span>
          <span>{signed(valueCents)}</span>
        </div>
      )}
      {valueCents !== null && vague && (
        <button
          type="button"
          className={cx(look.text, look.small, styles.vague)}
          onClick={() => setForm({ kind: 'loan', entry: vague })}
        >
          Add loan amount
        </button>
      )}
      {valueCents !== null && equityCents !== null && owedCents !== null && owedCents > 0 && (
        <>
          <div className={cx(look.track, styles.own)}>
            <i style={{ width: `${Math.max(0, (equityCents / valueCents) * 100)}%` }} />
          </div>
          <div className={cx(look.head, look.mute, look.small)}>
            <span>Equity {signed(equityCents)}</span>
            <span>Loans {signed(owedCents)}</span>
          </div>
        </>
      )}
      {earlier.length > 0 && (
        <Latest className={cx(styles.entries, latest && styles.before)} entries={earlier} />
      )}
    </section>
  );
}

/** An amount, with the form or the page behind it where it can be changed. */
function Row({
  href,
  edit,
  children,
}: {
  href?: string;
  edit?: (() => void) | null;
  children: ReactNode;
}) {
  return (
    <li>
      {edit ? (
        <button type="button" onClick={edit}>
          {children}
        </button>
      ) : href ? (
        <a className={styles.row} href={href}>
          {children}
        </a>
      ) : (
        <div className={styles.row}>{children}</div>
      )}
    </li>
  );
}
