'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Icon } from '@/components/shell/Icons';
import { Badge, Button, Card, cx, Pagination, SearchField, Table } from '@/components/ui';
import type { EntryKind } from '@/lib/expenses/entry';
import { ANCHOR, entryHref } from '@/lib/expenses/where';
import { placeName } from '@/lib/homes/plan';
import { formatMoney } from '@/lib/ledger/statement';
import { formatDollars, unitName } from '@/lib/properties/format';
import type { EntryProperty } from '@/lib/properties/places';
import look from '../look/look.module.css';
import type { EntryList } from './entry-list';
import { ExpenseDialog, IncomeDialog, RepeatingDialog } from './EntryDialogs';
import { KINDS, labelOf, partyOf, repeatOf, type EntryView, type RepeatingEntry } from './kinds';
import { receiptHref } from './Receipts';
import { Repeating } from './Repeating';
import styles from './entries.module.css';
import returns from './returns.module.css';

/** The totals of a whole range, the largest first. */
type ByCategory = { category: string; label: string; amountCents: number }[];

/** An address with those of its parts that have a value. */
function address(path: string, parts: Record<string, string>) {
  const query = new URLSearchParams(Object.entries(parts).filter(([, value]) => value));
  return query.size ? `${path}?${query}` : path;
}

/**
 * What was spent in a range, or what came in besides the rent: by category, and each entry to look up,
 * put right or remove. Under it those that come back.
 */
export function Entries({
  list,
  byCategory,
  properties,
  propertyId,
  unitId,
  path,
  params,
  adding = false,
}: {
  list: EntryList;
  byCategory: Record<EntryKind, ByCategory>;
  /** What an entry can be for. */
  properties: EntryProperty[];
  /** The property this is about, or the home, if it is about one. */
  propertyId?: string;
  unitId?: string;
  /** The page this is on, and what its address has to keep. */
  path: string;
  params: Record<string, string>;
  /** Opens the form right away. */
  adding?: boolean;
}) {
  const [open, setOpen] = useState<EntryView | 'new' | null>(adding ? 'new' : null);
  const [changing, setChanging] = useState<RepeatingEntry | null>(null);
  const { kind, total, category, search } = list;
  const words = KINDS[kind];
  const entries: EntryView[] = list.entries;
  const repeating: RepeatingEntry[] = list.repeating;
  const totals = byCategory[kind];
  const sum = totals.reduce((all, { amountCents }) => all + amountCents, 0);
  // One that has nothing stays, or there would be no way to let go of it.
  const bars =
    category && !totals.some((entry) => entry.category === category)
      ? [...totals, { category, label: words.labels[category], amountCents: 0 }]
      : totals;
  const href = (over: Record<string, string>) =>
    address(path, { ...params, ...list.asked, ...over });
  const several = !propertyId && properties.length > 1;
  const homes = !several && !unitId && entries.some(({ unitNumber }) => unitNumber);
  const described = entries.some((entry) => partyOf(entry) || entry.description);
  const opened = open === 'new' ? undefined : (open ?? undefined);
  const its = opened && repeating.find(({ id }) => id === repeatOf(opened));
  /** The way to what was saved, unless it is right here: its month, on its property's page. */
  const elsewhere = (data: FormData) => {
    const [property, home, day, chosen] = ['propertyId', 'unitId', words.day, 'category'].map(
      (name) => String(data.get(name) ?? ''),
    );
    const inList =
      !search &&
      (!propertyId || property === propertyId) &&
      (!unitId || home === unitId) &&
      (!category || chosen === category) &&
      day >= list.from &&
      (!list.before || day < list.before);
    // Newest first: a page goes from the day of its first entry back to that of its last one.
    const stayed = open !== 'new' && open?.day === day;
    const onPage =
      stayed ||
      ((list.page === 1 || day < entries[0].day) &&
        (list.page * list.size >= total || day >= entries[entries.length - 1].day));
    if (inList && onPage) return undefined;
    const its = home === unitId ? unitId : null;
    return { label: 'Show', href: entryHref(kind, { propertyId: property, unitId: its, day }) };
  };
  const dialog = {
    repeating: its,
    change: () => {
      setOpen(null);
      setChanging(its ?? null);
    },
    properties,
    likely: { propertyId, unitId },
    afterwards: elsewhere,
    onClose: () => setOpen(null),
  };
  return (
    <>
      <Card flush id={ANCHOR[kind]} className={returns.anchor}>
        <div className={cx('card-header', styles.head)}>
          <div className={returns.headTitle}>
            <h3 className="sr-only">{words.list}</h3>
            <div className={cx(look.seg, styles.kinds)} role="group" aria-label="Show">
              {(['cost', 'income'] as const).map((one) => (
                <Link
                  key={one}
                  href={address(path, { ...params, list: one === 'income' ? one : '' })}
                  scroll={false}
                  prefetch={false}
                  aria-current={one === kind ? 'true' : undefined}
                >
                  {KINDS[one].list}
                </Link>
              ))}
            </div>
            <span className="muted">{formatDollars(Math.round(sum) / 100)} total</span>
          </div>
          {(list.long || search) && (
            <SearchField defaultValue={search} placeholder={`Search ${words.list.toLowerCase()}`} />
          )}
          <Button size="sm" icon="plus" onClick={() => setOpen('new')}>
            {words.add}
          </Button>
        </div>
        {bars.length > 0 && (
          <ul
            className={cx(returns.barList, returns.twoColumns, styles.categories)}
            aria-label={`${words.list} by category`}
          >
            {bars.map((entry) => {
              const share = sum > 0 ? (entry.amountCents / sum) * 100 : 0;
              const chosen = entry.category === category;
              return (
                <li key={entry.category} data-chosen={chosen || undefined}>
                  <Link
                    href={href({ category: chosen ? '' : entry.category })}
                    scroll={false}
                    prefetch={false}
                    aria-current={chosen ? 'true' : undefined}
                    aria-label={chosen ? `${entry.label}, show all` : undefined}
                  >
                    {chosen && <Icon name="close" />}
                    {entry.label}
                  </Link>
                  <strong>
                    {formatDollars(Math.round(entry.amountCents) / 100)}{' '}
                    <span className="muted">· {share.toFixed(1)}%</span>
                  </strong>
                  {share > 0 && (
                    <span
                      className={cx(
                        returns.bar,
                        kind === 'cost' ? returns.expenseBar : returns.incomeBar,
                      )}
                      style={{ width: `${share}%` }}
                      aria-hidden="true"
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {entries.length ? (
          <Table mobile="cards" className={styles.table} aria-label={words.list}>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Category</th>
                {described && <th scope="col">Details</th>}
                {(several || homes) && <th scope="col">{several ? 'Property' : 'Home'}</th>}
                <th scope="col" className="num">
                  Amount
                </th>
                <th scope="col" aria-label="Edit" />
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => {
                const { id, date, upcoming, description, unitNumber } = entry;
                const label = labelOf(entry);
                const place = several ? placeName(entry) : homes ? unitNumber : null;
                const amount = formatMoney(entry.amountCents);
                // The dot stays with the name when the line breaks.
                const about = [partyOf(entry), description].filter(Boolean).join('\u00a0· ');
                return (
                  <tr key={id}>
                    <td data-cell="date">
                      {date}
                      {upcoming && <Badge>Upcoming</Badge>}
                    </td>
                    <td data-cell="category">{label}</td>
                    {described && (
                      <td data-cell="details">
                        <span>{about}</span>
                      </td>
                    )}
                    {(several || homes) && (
                      <td data-cell="property">{place && <span>{place}</span>}</td>
                    )}
                    <td data-cell="sum" className="num">
                      {'receipts' in entry &&
                        entry.receipts.map((receipt) => (
                          <a
                            key={receipt.id}
                            className={styles.receipt}
                            href={receiptHref(receipt.id)}
                            target="_blank"
                            rel="noreferrer"
                            aria-label={`Receipt ${receipt.name}`}
                          >
                            <Icon name="clip" size={16} />
                          </a>
                        ))}
                      {amount}
                    </td>
                    <td data-cell="edit" className="end">
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={`Edit ${[label, amount, date, several ? place : place && unitName(place)].filter(Boolean).join(', ')}`}
                        onClick={() => setOpen(entry)}
                      >
                        Edit
                      </Button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        ) : (
          <p className={cx('muted', styles.none)}>
            {category || search ? 'No matches.' : `No ${words.list.toLowerCase()} this period.`}
          </p>
        )}
        <Pagination
          page={list.page}
          total={total}
          size={list.size}
          noun={words.entries}
          scroll={false}
          href={(page) => href({ page: page > 1 ? String(page) : '' })}
        />
      </Card>
      {repeating.length > 0 && (
        <Repeating
          kind={kind}
          entries={repeating}
          several={several}
          homes={!unitId}
          edit={setChanging}
        />
      )}
      {open &&
        (kind === 'income' ? (
          <IncomeDialog entry={opened && 'payer' in opened ? opened : undefined} {...dialog} />
        ) : (
          <ExpenseDialog entry={opened && 'vendor' in opened ? opened : undefined} {...dialog} />
        ))}
      {changing && (
        <RepeatingDialog
          entry={changing}
          properties={properties}
          onClose={() => setChanging(null)}
        />
      )}
    </>
  );
}
