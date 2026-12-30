'use client';

import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { loadTaxesAction } from '@/app/(manager)/taxes/actions';
import { signed } from '@/lib/money/look';
import {
  addUp,
  DEPRECIATION_LINE,
  INTEREST_LINE,
  lineIn,
  sheetsOf,
  yearBeside,
  yearFrom,
  type Sheet,
  type SheetLine,
  type TaxBooks,
  type Taxes,
} from '@/lib/taxes/core';
import { useAddress } from '../look/address';
import look from '../look/look.module.css';
import { useLive } from '../look/live';
import money from '../money/money.module.css';
import { Icon } from '../shell/Icons';
import { cx } from '../ui/cx';
import { TaxPanel, type TaxForm } from './TaxPanel';
import { about, lineAbout } from './words';
import styles from './taxes.module.css';

const ADDRESS = ['year', 'property'] as const;
/** On a phone all homes together are opened like one property. */
const ALL = 'all';

/** A year for the tax return: of all homes, and of each property. */
export function TaxView({ taxes: given }: { taxes: Taxes }) {
  const [taxes, reload] = useLive(given, loadTaxesAction);
  const { values, show, open, close } = useAddress(ADDRESS);
  const [entry, setForm] = useState<TaxForm | null>(null);
  // Back closes a form with the panel it is in.
  const form = values.property ? entry : null;
  const year = yearFrom(values.year, taxes);
  const running = year === taxes.today.slice(0, 4);
  const rows = sheetsOf(taxes, year);
  const chosen = rows.find(({ book }) => book.id === values.property);
  // With a single property there is nothing to choose: it is all there is.
  const one = chosen ?? (rows.length === 1 ? rows[0] : undefined);
  const opened = !!chosen || values.property === ALL;
  const all = addUp(rows.map(({ sheet }) => sheet));

  // Closing it leaves the keyboard where it was opened from.
  const last = useRef('');
  useEffect(() => {
    if (last.current && !values.property && document.activeElement === document.body)
      document
        .querySelector<HTMLElement>(`[data-books="${CSS.escape(last.current)}"]`)
        ?.focus({ preventScroll: true });
    last.current = values.property;
  }, [values.property]);

  const see = (property: string, form: TaxForm | null = null) => {
    setForm(form);
    (opened ? show : open)({ property });
  };
  const step = (by: 1 | -1) => {
    const next = yearBeside(year, by, taxes);
    return (
      <button
        type="button"
        className={cx('btn btn-secondary', look.square)}
        aria-label={by < 0 ? 'Earlier year' : 'Later year'}
        disabled={!next}
        onClick={() => {
          setForm(null);
          if (next) show({ year: next === yearFrom('', taxes) ? '' : next });
        }}
      >
        <Icon name={by < 0 ? 'left' : 'right'} size={20} weight={2} />
      </button>
    );
  };
  const row = (id: string, label: string, sheet: Sheet, book?: TaxBooks) => {
    const interest = lineIn(sheet, INTEREST_LINE);
    const depreciation = lineIn(sheet, DEPRECIATION_LINE);
    const costs = sheet.total.cents - (interest?.cents ?? 0) - (depreciation?.cents ?? 0);
    const query = new URLSearchParams({ ...(values.year && { year }), property: id });
    const enter = (form: TaxForm, line?: SheetLine) => (
      <td className={money.far}>
        {book && line?.missing ? (
          <button
            type="button"
            className={look.text}
            aria-label={`Add ${form}, ${book.name}`}
            onClick={() => see(book.id, form)}
          >
            Add
          </button>
        ) : (
          lineAbout(line)
        )}
      </td>
    );
    return (
      <tr key={id} data-on={(id === ALL ? !chosen : chosen?.book.id === id) || undefined}>
        <th scope="row">
          <a
            data-books={id}
            aria-current={values.property === id ? 'true' : undefined}
            href={`/taxes?${query}`}
            onClick={(event: MouseEvent) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              see(id);
            }}
          >
            {label}
            {book?.archivedOn && <small>Archived</small>}
          </a>
        </th>
        <td className={money.far}>{signed(sheet.received.cents)}</td>
        <td className={money.far}>{signed(costs)}</td>
        {enter('interest', interest)}
        {enter('depreciation', depreciation)}
        <td data-short={sheet.income.cents < 0 || undefined}>
          <b>{about(sheet.income)}</b>
        </td>
      </tr>
    );
  };

  return (
    <div className={look.body}>
      <div className={look.main}>
        <div className={look.top}>
          <div className={money.step}>
            <h1 aria-live="polite">
              Taxes {year}
              {running && <span className={styles.soFar}> so far</span>}
            </h1>
            {step(-1)}
            {step(1)}
          </div>
          <div className={look.side}>
            <a className="btn btn-secondary" href={`/taxes/export?year=${year}`} download>
              <Icon name="download" size={18} weight={2} />
              Download
            </a>
          </div>
        </div>
        <table className={cx(money.table, styles.table)}>
          <thead>
            <tr>
              <th scope="col">Property</th>
              <th scope="col" className={money.far}>
                Received
              </th>
              <th scope="col" className={money.far}>
                Costs
              </th>
              <th scope="col" className={money.far}>
                Interest
              </th>
              <th scope="col" className={money.far}>
                Depreciation
              </th>
              <th scope="col">Income</th>
            </tr>
          </thead>
          <tbody>{rows.map(({ book, sheet }) => row(book.id, book.name, sheet, book))}</tbody>
          {rows.length !== 1 && <tfoot>{row(ALL, 'All homes', all)}</tfoot>}
        </table>
      </div>
      <TaxPanel
        book={one?.book}
        sheet={one?.sheet ?? all}
        year={year}
        today={taxes.today}
        all={!chosen}
        opened={opened}
        form={form}
        setForm={(next) => {
          // With one property it is there before anybody opened it.
          if (next && one && !opened) open({ property: one.book.id });
          setForm(next);
        }}
        reload={reload}
        close={() => {
          setForm(null);
          close({ property: '' });
        }}
      />
    </div>
  );
}
