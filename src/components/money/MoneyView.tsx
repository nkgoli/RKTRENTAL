'use client';

import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { loadMoneyAction } from '@/app/(manager)/money/actions';
import {
  barsOf,
  isYear,
  monthIn,
  monthsOf,
  returnsOf,
  spanFrom,
  stepFrom,
  sumsOf,
  type Books,
  type Money,
  type Span,
  type Sums,
} from '@/lib/money/books';
import { percent, signed, spanBrief, spanName, taken } from '@/lib/money/look';
import { useAddress } from '../look/address';
import look from '../look/look.module.css';
import { useLive } from '../look/live';
import { MoreMenu } from '../look/Panel';
import { useGo } from '../shell/go';
import { Icon } from '../shell/Icons';
import { cx } from '../ui/cx';
import { MoneyPanel, type MoneyForm } from './MoneyPanel';
import styles from './money.module.css';

const ADDRESS = ['when', 'property', 'add'] as const;
/** On a phone all homes together are opened like one property. */
const ALL = 'all';
const HOME = '/money';
const BARS: { key: keyof Sums; label: string }[] = [
  { key: 'rent', label: 'Rent' },
  { key: 'other', label: 'Other' },
  { key: 'costs', label: 'Costs' },
  { key: 'loans', label: 'Loans' },
  { key: 'left', label: 'Left' },
];

const asked = (add: string): MoneyForm | null =>
  add === 'cost' || add === 'income' || add === 'loan' ? { kind: add } : null;

/** What comes in, what goes out and what is left: of all homes, and of each property. */
export function MoneyView({ money: given }: { money: Money }) {
  const [money, reload] = useLive(given, loadMoneyAction);
  const { values, show, open, close } = useAddress(ADDRESS);
  const [entry, setForm] = useState(() => asked(values.add));
  // Back closes a form with the panel it is in.
  const form = values.property || values.add ? entry : null;
  const { books } = money;
  // Most have nothing but their rent.
  const others = books.some(({ otherIncome }) => Object.keys(otherIncome).length > 0);
  const span = spanFrom(values.when, money);
  const months = monthsOf(span);
  const year = isYear(span);
  const chosen = books.find(({ id }) => id === values.property);
  // With a single property there is nothing to choose: it is all there is.
  const one = chosen ?? (books.length === 1 ? books[0] : undefined);
  const opened = !!chosen || values.property === ALL || !!form;
  const its = one ? `?property=${one.id}` : '';
  const taxed = new URLSearchParams({
    ...(year && { year: span }),
    ...(chosen && { property: chosen.id }),
  });
  const more = [
    { label: 'Taxes', href: `/taxes${taxed.size ? `?${taxed}` : ''}` },
    { label: 'Returns', href: `/returns${its}` },
    { label: 'ROI analysis', href: `/roi-analysis${its}` },
    { label: 'Owner payouts', href: '/payments#owner-payouts-heading' },
  ];
  const name = one?.name ?? 'All homes';
  const at = (next: Span) => ({ when: next === money.month ? '' : next });
  const seeAt = (next: Span, property = values.property) => show({ ...at(next), property });

  // Only what was asked for by a link; it is not asked again after reloading.
  useEffect(() => {
    if (values.add) show({ add: '', property: values.property || ALL });
  }, [show, values.add, values.property]);
  const go = useCallback(
    (query: URLSearchParams) => {
      const next = asked(query.get('add') ?? '');
      if (!next) return false;
      setForm(next);
      (window.history.state?.opened ? show : open)({ property: ALL });
      return true;
    },
    [open, show],
  );
  useGo(HOME, go);

  // Closing it leaves the keyboard where it was opened from.
  const last = useRef('');
  useEffect(() => {
    if (last.current && !values.property && document.activeElement === document.body)
      document
        .querySelector<HTMLElement>(`[data-books="${CSS.escape(last.current)}"]`)
        ?.focus({ preventScroll: true });
    last.current = values.property;
  }, [values.property]);

  const see = (property: string) => {
    setForm(null);
    (opened ? show : open)({ property });
  };
  const row = (id: string, label: string, list: Books[]) => {
    const { rent, other, costs, loans, left } = sumsOf(list, months);
    const rates = returnsOf(list, span, money);
    const query = new URLSearchParams({ ...(values.when && at(span)), property: id });
    return (
      <tr key={id} data-on={(id === ALL ? !chosen : chosen?.id === id) || undefined}>
        <th scope="row">
          <a
            data-books={id}
            aria-current={values.property === id ? 'true' : undefined}
            href={`${HOME}?${query}`}
            onClick={(event: MouseEvent) => {
              if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
              event.preventDefault();
              see(id);
            }}
          >
            {label}
          </a>
        </th>
        <td>{signed(rent)}</td>
        {others && <td className={styles.far}>{signed(other)}</td>}
        <td className={styles.far}>{signed(costs)}</td>
        <td className={styles.far}>{signed(loans)}</td>
        <td data-short={left < 0 || undefined}>
          <b>{signed(left)}</b>
        </td>
        <td>{percent(rates.capRate, rates)}</td>
      </tr>
    );
  };
  const step = (by: 1 | -1) => {
    const next = stepFrom(span, by, money);
    const which = `${by < 0 ? 'Earlier' : 'Later'} ${year ? 'year' : 'month'}`;
    return (
      <button
        type="button"
        className={cx('btn btn-secondary', look.square)}
        aria-label={which}
        disabled={!next}
        onClick={() => next && seeAt(next)}
      >
        <Icon name={by < 0 ? 'left' : 'right'} size={20} weight={2} />
      </button>
    );
  };
  const all = sumsOf(books, months);
  const range = new URLSearchParams({
    ...(one && { property: one.id }),
    period: 'CUSTOM',
    from: months[0],
    to: months[months.length - 1],
  });

  return (
    <div className={look.body}>
      <div className={look.main}>
        <div className={look.top}>
          <div className={styles.step}>
            <h1 aria-live="polite">
              <span className={styles.far}>{spanName(span)}</span>
              <span className={styles.near}>{spanBrief(span)}</span>
            </h1>
            {step(-1)}
            {step(1)}
          </div>
          <div className={look.side}>
            <div className={look.seg} role="group" aria-label="Show">
              <button
                type="button"
                aria-pressed={!year}
                onClick={() => year && seeAt(monthIn(span, money))}
              >
                Month
              </button>
              <button
                type="button"
                aria-pressed={year}
                onClick={() => !year && show({ when: span.slice(0, 4) })}
              >
                Year
              </button>
            </div>
            <MoreMenu>
              {more.map(({ label, href }) => (
                <li key={href}>
                  <a href={href}>{label}</a>
                </li>
              ))}
              <li>
                <a href={`/returns/export?${range}`} download>
                  Export
                </a>
              </li>
            </MoreMenu>
          </div>
        </div>
        <Bars of={books.length > 1 ? 'All homes' : name} sums={all} others={others} />
        <table className={cx(styles.table, others && styles.tight)}>
          <thead>
            <tr>
              <th scope="col">Property</th>
              <th scope="col">Rent</th>
              {others && (
                <th scope="col" className={styles.far}>
                  Other
                </th>
              )}
              <th scope="col" className={styles.far}>
                Costs
              </th>
              <th scope="col" className={styles.far}>
                Loan
              </th>
              <th scope="col">Left</th>
              <th scope="col">Return</th>
            </tr>
          </thead>
          <tbody>{books.map((book) => row(book.id, book.name, [book]))}</tbody>
          {books.length > 1 && <tfoot>{row(ALL, 'All homes', books)}</tfoot>}
        </table>
      </div>
      <MoneyPanel
        name={name}
        one={one}
        all={!chosen}
        opened={opened}
        money={money}
        span={span}
        see={seeAt}
        form={form}
        setForm={(next) => {
          setForm(next);
          if (next && !opened) open({ property: ALL });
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

function Bars({ of, sums, others }: { of: string; sums: Sums; others: boolean }) {
  const bars = barsOf(sums);
  return (
    <ul className={styles.fall} aria-label={of}>
      {BARS.filter(({ key }) => others || key !== 'other').map(({ key, label }) => (
        <li key={key}>
          <span>{label}</span>
          <span className={styles.lane} aria-hidden="true">
            <i
              data-bar={key === 'left' && sums.left < 0 ? 'short' : key}
              style={{ left: `${bars[key].from}%`, width: `${bars[key].width}%` }}
            />
          </span>
          <b>{key === 'costs' || key === 'loans' ? taken(sums[key]) : signed(sums[key])}</b>
        </li>
      ))}
    </ul>
  );
}
