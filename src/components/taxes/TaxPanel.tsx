'use client';

import { Fragment } from 'react';
import { signed } from '@/lib/money/look';
import {
  DEPRECIATION_LINE,
  INCOME_LINE,
  INTEREST_LINE,
  RENT_LINE,
  TOTAL_LINE,
  type Sheet,
  type SheetLine,
  type TaxBooks,
} from '@/lib/taxes/core';
import look from '../look/look.module.css';
import { Door, Panel } from '../look/Panel';
import money from '../money/money.module.css';
import { cx } from '../ui/cx';
import { DepreciationForm, InterestForm } from './forms';
import { about, lineAbout, resultOf } from './words';
import styles from './taxes.module.css';

/** What is being entered. */
export type TaxForm = 'interest' | 'depreciation';
const FORMS: Record<number, TaxForm> = {
  [INTEREST_LINE]: 'interest',
  [DEPRECIATION_LINE]: 'depreciation',
};

/** The lines of the form for one property, or for all of them together, beside the table. */
export function TaxPanel({
  book,
  sheet,
  year,
  today,
  all,
  opened,
  form,
  setForm,
  reload,
  close,
}: {
  /** The property it is about, unless it is about all of them. */
  book?: TaxBooks;
  sheet: Sheet;
  year: string;
  today: string;
  /** Nothing was chosen: on a large screen it stays where it is. */
  all: boolean;
  /** Somebody opened it. On a phone it isn't there before. */
  opened: boolean;
  form: TaxForm | null;
  setForm: (form: TaxForm | null) => void;
  /** Loads everything again after something was saved. */
  reload: () => Promise<void>;
  close: () => void;
}) {
  const name = book?.name ?? 'All homes';
  const result = resultOf(sheet.income);
  const ways = {
    done: async () => {
      setForm(null);
      await reload();
    },
    cancel: () => setForm(null),
  };
  const amount = (line: SheetLine) => {
    const form = FORMS[line.line];
    if (!book || !form) return lineAbout(line);
    const words = line.missing ? 'Add' : about(line);
    return (
      <button
        type="button"
        className={look.text}
        aria-label={`${line.name}, ${words}`}
        onClick={() => setForm(form)}
      >
        {words}
      </button>
    );
  };
  const costs = new URLSearchParams({ when: year, ...(book && { property: book.id }) });
  const content = (
    <>
      <Door
        title={name}
        word
        mark="ink"
        under="Schedule E"
        status={`${result.amount} ${result.word.toLowerCase()}`}
        close={opened ? close : undefined}
      />
      {book && form === 'interest' && (
        <InterestForm key={book.id} book={book} year={year} today={today} {...ways} />
      )}
      {book && form === 'depreciation' && <DepreciationForm key={book.id} book={book} {...ways} />}
      <section className={look.sec}>
        <table className={styles.sheet}>
          <thead className="sr-only">
            <tr>
              <th scope="col">Line</th>
              <th scope="col">Name</th>
              <th scope="col">Amount</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>{RENT_LINE}</td>
              <th scope="row">Rents received</th>
              <td>{signed(sheet.rent)}</td>
            </tr>
          </tbody>
          <tbody>
            {sheet.lines.map((line) => (
              <Fragment key={line.line}>
                <tr>
                  <td>{line.line}</td>
                  <th scope="row">{line.name}</th>
                  <td>{amount(line)}</td>
                </tr>
                {line.parts.length > 1 &&
                  line.parts.map((part) => (
                    <tr key={part.name} className={styles.part}>
                      <td />
                      <th scope="row">{part.name}</th>
                      <td>{signed(part.cents)}</td>
                    </tr>
                  ))}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td>{TOTAL_LINE}</td>
              <th scope="row">Total expenses</th>
              <td>{about(sheet.total)}</td>
            </tr>
            <tr data-short={sheet.income.cents < 0 || undefined}>
              <td>{INCOME_LINE}</td>
              <th scope="row">{result.word}</th>
              <td>{result.amount}</td>
            </tr>
          </tfoot>
        </table>
      </section>
      <section className={cx(look.sec, look.head)}>
        <span className={cx(look.mute, look.small)}>For your tax preparer. Not tax advice.</span>
        {!book?.archivedOn && (
          <a className={look.text} href={`/money?${costs}`}>
            See costs
          </a>
        )}
      </section>
    </>
  );
  if (!opened)
    return (
      <aside className={cx(look.panel, money.resting)} aria-label={name}>
        <div className={look.inner}>{content}</div>
      </aside>
    );
  return (
    <Panel label={name} step={form ?? ''} close={close} className={all ? money.all : undefined}>
      {content}
    </Panel>
  );
}
