'use client';

import { useEffect, useState, type CSSProperties } from 'react';
import { loadCostsAction, loadIncomeAction } from '@/app/(manager)/money/actions';
import { mayOpen } from '@/lib/auth/areas';
import type { EntryKind } from '@/lib/expenses/entry';
import { INTERVAL_RATES } from '@/lib/expenses/repeating';
import type { ExpenseView } from '@/lib/expenses/view';
import { ANCHOR } from '@/lib/expenses/where';
import { shortDay, usd } from '@/lib/homes/look';
import { placeName } from '@/lib/homes/plan';
import type { IncomeView } from '@/lib/income/view';
import {
  isYear,
  kindsIn,
  monthIn,
  monthsOf,
  returnsOf,
  sumsOf,
  yearAround,
  type Books,
  type KindSum,
  type Money,
  type Span,
} from '@/lib/money/books';
import type { Entries } from '@/lib/money/entries';
import { percent, returnSpan, signed, spanBrief } from '@/lib/money/look';
import type { MortgageView } from '@/lib/mortgages/view';
import { unitName } from '@/lib/properties/format';
import { cashInvestedCents } from '@/lib/returns/core';
import look from '../look/look.module.css';
import { Door, Panel } from '../look/Panel';
import {
  KINDS,
  labelOf,
  partyOf,
  repeatOf,
  type EntryView,
  type RepeatingEntry,
} from '../returns/kinds';
import { Icon } from '../shell/Icons';
import { useMember } from '../shell/member';
import { cx } from '../ui/cx';
import { CostForm, IncomeForm, LoanForm, RepeatingForm, type Entered } from './forms';
import styles from './money.module.css';

/** What is being written down or put right. */
export type MoneyForm =
  | { kind: 'cost'; entry?: ExpenseView }
  | { kind: 'income'; entry?: IncomeView }
  | { kind: 'repeating'; entry: RepeatingEntry }
  | { kind: 'loan'; entry?: MortgageView };

/** The money of one property, or of all of them, beside the table. */
export function MoneyPanel({
  name,
  one,
  all,
  opened,
  money,
  span,
  see,
  form,
  setForm,
  reload,
  close,
}: {
  name: string;
  /** The property it is about, unless it is about all of them. */
  one?: Books;
  /** Nothing was chosen: on a large screen it stays where it is. */
  all: boolean;
  /** Somebody opened it. On a phone it isn't there before. */
  opened: boolean;
  money: Money;
  span: Span;
  see: (span: Span, property?: string) => void;
  form: MoneyForm | null;
  setForm: (form: MoneyForm | null) => void;
  /** Loads the books again after something was saved. */
  reload: () => Promise<void>;
  close: () => void;
}) {
  /** Those that are shown one by one. They stay when another property is opened. */
  const [shown, setShown] = useState<Shown>({});
  const [version, setVersion] = useState(0);
  const books = one ? [one] : money.books;
  const months = monthsOf(span);
  const homes = books.reduce((sum, book) => sum + book.homes, 0);
  const loans = money.loans.filter(({ propertyId }) => !one || propertyId === one.id);
  const backOf = { cost: money.repeating, income: money.repeatingIncome };
  const entered = form?.kind === 'cost' || form?.kind === 'income' ? form : null;
  const its: RepeatingEntry | undefined =
    entered?.entry && [...backOf[entered.kind]].find(({ id }) => id === repeatOf(entered.entry!));
  const changed = async () => {
    setVersion((count) => count + 1);
    await reload();
  };
  const entry = {
    properties: money.places,
    propertyId: one?.id,
    /** Where to find what isn't among the sums that are shown. */
    elsewhere: ({ propertyId, day }: Entered) =>
      months.includes(day.slice(0, 7)) && (!one || one.id === propertyId)
        ? undefined
        : { label: 'Show', onClick: () => see(day.slice(0, 7), one && propertyId) },
    changed,
    done: async () => {
      setForm(null);
      await changed();
    },
    cancel: () => setForm(null),
  };
  const entering = {
    ...entry,
    month: isYear(span) ? monthIn(span, money) : span,
    repeating: its,
    change: () => its && setForm({ kind: 'repeating', entry: its }),
  };
  const behind = { one, span, version, month: money.month };
  const step = form ? `${form.kind} ${form.entry?.id ?? 'new'}` : '';
  const content = (
    <>
      <Door
        title={name}
        word
        mark="ink"
        under={`${homes} ${homes === 1 ? 'home' : 'homes'}`}
        status={`${signed(sumsOf(books, months).left)} left`}
        close={opened ? close : undefined}
      />
      {form?.kind === 'cost' && <CostForm key={step} {...entering} entry={form.entry} />}
      {form?.kind === 'income' && <IncomeForm key={step} {...entering} entry={form.entry} />}
      {form?.kind === 'repeating' && <RepeatingForm key={step} {...entry} entry={form.entry} />}
      {form?.kind === 'loan' && <LoanForm key={step} loan={form.entry} {...entry} />}
      <EachMonth books={books} money={money} span={span} see={see} />
      <Price books={books} one={one} />
      <Return books={books} money={money} span={span} />
      <Kinds
        kind="income"
        sums={kindsIn(
          books.map(({ otherIncome }) => otherIncome),
          months,
        )}
        add={() => setForm({ kind: 'income' })}
        load={loadIncomeAction}
        edit={(income) => setForm({ kind: 'income', entry: income })}
        shown={shown}
        setShown={setShown}
        {...behind}
      />
      <Repeating
        kind="income"
        entries={backOf.income}
        edit={(income) => setForm({ kind: 'repeating', entry: income })}
        {...behind}
      />
      <Kinds
        kind="cost"
        sums={kindsIn(
          books.map(({ costs }) => costs),
          months,
        )}
        add={() => setForm({ kind: 'cost' })}
        load={loadCostsAction}
        edit={(cost) => setForm({ kind: 'cost', entry: cost })}
        shown={shown}
        setShown={setShown}
        {...behind}
      />
      <Repeating
        kind="cost"
        entries={backOf.cost}
        edit={(cost) => setForm({ kind: 'repeating', entry: cost })}
        {...behind}
      />
      <section className={look.sec}>
        <div className={look.head}>
          <h2>Loans</h2>
          <button
            type="button"
            className={look.text}
            aria-label="Add loan"
            onClick={() => setForm({ kind: 'loan' })}
          >
            Add
          </button>
        </div>
        {loans.length > 0 && (
          <ul className={styles.entries}>
            {loans.map((loan) => {
              const about = [!one && loan.lender, loan.term].filter(Boolean).join(' · ');
              return (
                <li key={loan.id}>
                  <button type="button" onClick={() => setForm({ kind: 'loan', entry: loan })}>
                    <b>{(one ? loan.lender : loan.propertyName) || 'Loan'}</b>
                    <span>{usd(loan.monthlyCents)} a month</span>
                    {about && <small>{about}</small>}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
  if (!opened)
    return (
      <aside className={cx(look.panel, styles.resting)} aria-label={name}>
        <div className={look.inner}>{content}</div>
      </aside>
    );
  return (
    <Panel label={name} step={step} close={close} className={all ? styles.all : undefined}>
      {content}
    </Panel>
  );
}

/** What was left in each of twelve months. Choosing one shows it on the whole page. */
function EachMonth({
  books,
  money,
  span,
  see,
}: {
  books: Books[];
  money: Money;
  span: Span;
  see: (span: Span) => void;
}) {
  const [over, setOver] = useState<string | null>(null);
  const months = yearAround(span, money).map((month) => ({
    month,
    left: sumsOf(books, [month]).left,
  }));
  const top = Math.max(0, ...months.map(({ left }) => left));
  const under = Math.max(0, ...months.map(({ left }) => -left));
  const room = top + under || 1;
  const told = months.find(({ month }) => month === (over ?? span));
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Left each month</h2>
        {told && (
          <span className={look.num}>
            <span className={look.mute}>{spanBrief(told.month)}</span> {signed(told.left)}
          </span>
        )}
      </div>
      <div
        className={styles.cols}
        style={{ '--ground': `${(under / room) * 100}%` } as CSSProperties}
        onPointerLeave={() => setOver(null)}
      >
        {months.map(({ month, left }) => (
          <button
            key={month}
            type="button"
            aria-label={`${spanBrief(month)}, ${signed(left)}`}
            aria-pressed={month === span}
            disabled={month < money.first || month > money.last}
            onClick={() => see(month)}
            onPointerEnter={({ pointerType }) => pointerType === 'mouse' && setOver(month)}
            onFocus={() => setOver(month)}
            onBlur={() => setOver(null)}
          >
            <span className={styles.plot}>
              {left !== 0 && (
                <i
                  data-short={left < 0 || undefined}
                  style={{ height: `max(2px, ${(Math.abs(left) / room) * 100}%)` }}
                />
              )}
            </span>
            <span className={styles.letter}>{spanBrief(month)[0]}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** What was paid for it, and how much of that was borrowed. */
function Price({ books, one }: { books: Books[]; one?: Books }) {
  const who = useMember();
  // Where it is changed, by those who can.
  const at = one && `/properties/${one.id}/edit`;
  const editHref = at && mayOpen(who, at) ? at : null;
  const known = books.filter(({ purchase }) => purchase.purchasePriceCents);
  if (!known.length)
    return editHref ? (
      <section className={look.sec}>
        <div className={look.head}>
          <h2>Purchase price</h2>
          <a className={look.text} href={editHref}>
            Add
          </a>
        </div>
      </section>
    ) : null;
  const price = known.reduce((sum, { purchase }) => sum + purchase.purchasePriceCents!, 0);
  const own = known.reduce<number | null>((sum, { purchase }) => {
    const paid = cashInvestedCents(purchase);
    return sum === null || paid === null ? null : sum + paid;
  }, 0);
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Purchase price</h2>
        {editHref ? (
          <a className={look.text} href={editHref}>
            {signed(price)}
          </a>
        ) : (
          <b className={look.num}>{signed(price)}</b>
        )}
      </div>
      {known.length < books.length && (
        <p className={cx(look.mute, look.small, styles.part)}>
          {known.length} of {books.length} properties
        </p>
      )}
      {own !== null && own < price && (
        <>
          <div className={cx(look.track, styles.own)}>
            <i style={{ width: `${(own / price) * 100}%` }} />
          </div>
          <div className={cx(look.head, look.mute, look.small)}>
            <span>Yours {signed(own)}</span>
            <span>Loan {signed(price - own)}</span>
          </div>
        </>
      )}
    </section>
  );
}

function Return({ books, money, span }: { books: Books[]; money: Money; span: Span }) {
  const rates = returnsOf(books, span, money);
  if (rates.capRate === null) return null;
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>Return</h2>
        <span className={cx(look.mute, look.small)}>{returnSpan(rates, span, money)}</span>
      </div>
      <div className={look.line}>
        <span>Cap rate</span>
        <span>{percent(rates.capRate, rates)}</span>
      </div>
      {rates.cashOnCash !== null && (
        <div className={look.line}>
          <span>On your share</span>
          <span>{percent(rates.cashOnCash, rates)}</span>
        </div>
      )}
    </section>
  );
}

type Behind = {
  one?: Books;
  span: Span;
  /** Counts up when something was saved. */
  version: number;
  /** This month. */
  month: string;
};
/** One category of the costs, and one of the other income. */
type Shown = Partial<Record<EntryKind, string | null>>;
/** Those of one property and category in a month or a year. */
type Load<View> = (
  propertyId: string | null,
  category: string,
  span: Span,
) => Promise<Entries<View>>;

/** What the costs or the other income come to by category, with the entries behind each sum. */
function Kinds<View extends EntryView>({
  kind,
  sums,
  add,
  shown,
  setShown,
  ...behind
}: Behind & {
  kind: EntryKind;
  sums: KindSum<string>[];
  add: () => void;
  shown: Shown;
  setShown: (shown: Shown) => void;
  load: Load<View>;
  edit: (entry: View) => void;
}) {
  const { title, labels } = KINDS[kind];
  const open = shown[kind];
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>{title}</h2>
        <button type="button" className={look.text} aria-label={`Add ${kind}`} onClick={add}>
          Add
        </button>
      </div>
      {sums.map(({ kind: category, cents }) => (
        <div key={category}>
          <button
            type="button"
            className={cx(look.line, styles.kind)}
            aria-expanded={open === category}
            onClick={() => setShown({ ...shown, [kind]: open === category ? null : category })}
          >
            <span>
              {labels[category]}
              <Icon name="chevron-right" size={16} />
            </span>
            <span>{signed(cents)}</span>
          </button>
          {open === category && <EntriesOf kind={kind} category={category} {...behind} />}
        </div>
      ))}
    </section>
  );
}

/** Those that come back, with the day they are due next. */
function Repeating<Entry extends RepeatingEntry>({
  kind,
  entries,
  one,
  month,
  edit,
}: Behind & { kind: EntryKind; entries: Entry[]; edit: (entry: Entry) => void }) {
  const its = entries.filter(({ propertyId }) => !one || propertyId === one.id);
  if (!its.length) return null;
  return (
    <section className={look.sec}>
      <div className={look.head}>
        <h2>{KINDS[kind].repeating}</h2>
      </div>
      <ul className={styles.entries}>
        {its.map((entry) => {
          const label = labelOf(entry);
          const home = entry.unitNumber && unitName(entry.unitNumber);
          const about = [one ? home : label, partyOf(entry) ?? entry.description].filter(Boolean);
          return (
            <li key={entry.id}>
              <button type="button" onClick={() => edit(entry)}>
                <b>{one ? label : placeName(entry)}</b>
                <span>
                  {usd(entry.amountCents)} {INTERVAL_RATES[entry.everyMonths]}
                </span>
                <small>{[...about, `Next ${shortDay(entry.nextOn, month)}`].join(' · ')}</small>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Each cost behind a sum, or each time something came in. */
function EntriesOf<View extends EntryView>({
  one,
  kind,
  category,
  span,
  version,
  month,
  load,
  edit,
}: Behind & {
  kind: EntryKind;
  category: string;
  load: Load<View>;
  edit: (entry: View) => void;
}) {
  const property = one?.id ?? null;
  const [loaded, setLoaded] = useState<{ of: string; found: Entries<View> | null } | null>(null);
  const [again, setAgain] = useState(0);
  const of = [property, category, span, version, again].join('/');
  useEffect(() => {
    let left = false;
    load(property, category, span).then(
      (found) => left || setLoaded({ of, found }),
      () => left || setLoaded({ of, found: null }),
    );
    return () => {
      left = true;
    };
  }, [load, property, category, span, of]);
  if (!loaded) return <div className={cx(look.wait, styles.waiting)} />;
  if (!loaded.found)
    return (
      <p className={cx(look.line, look.mute)} role="alert">
        Could not be loaded
        <button type="button" className={look.text} onClick={() => setAgain(again + 1)}>
          Try again
        </button>
      </p>
    );
  const { entries, more } = loaded.found;
  const range = new URLSearchParams({
    ...(property && { property }),
    period: 'CUSTOM',
    from: monthsOf(span)[0],
    to: monthsOf(span).at(-1)!,
    ...(kind === 'income' && { list: kind }),
    category,
  });
  return (
    <ul className={styles.entries} aria-busy={loaded.of !== of}>
      {entries.map((entry) => {
        const about = [partyOf(entry), entry.description].filter(Boolean);
        const title = one ? (about.shift() ?? labelOf(entry)) : placeName(entry);
        const home = one && entry.unitNumber && unitName(entry.unitNumber);
        return (
          <li key={entry.id}>
            <button type="button" onClick={() => edit(entry)}>
              <b>{title}</b>
              <span>
                {'receipts' in entry && entry.receipts.length > 0 && (
                  <>
                    <Icon name="clip" size={16} />
                    <span className="sr-only">Receipt, </span>
                  </>
                )}
                {usd(entry.amountCents)}
              </span>
              <small>
                {[shortDay(entry.day, month), home, ...about].filter(Boolean).join(' · ')}
              </small>
            </button>
          </li>
        );
      })}
      {more && (
        <li>
          <a className={look.text} href={`/returns?${range}#${ANCHOR[kind]}`}>
            Show all
          </a>
        </li>
      )}
    </ul>
  );
}
