'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Icon } from '@/components/shell/Icons';
import { Badge, Button, Card, cx, Pagination, SearchField, Table } from '@/components/ui';
import { EXPENSE_CATEGORY_LABELS } from '@/lib/expenses/core';
import type { ExpenseView, RepeatingView } from '@/lib/expenses/view';
import { costHref } from '@/lib/expenses/where';
import { placeName } from '@/lib/homes/plan';
import { formatMoney } from '@/lib/ledger/statement';
import { formatDollars, unitName } from '@/lib/properties/format';
import type { EntryProperty } from '@/lib/properties/places';
import type { ExpenseList } from './expense-view';
import { ExpenseDialog, RepeatingDialog } from './ExpenseDialog';
import { receiptHref } from './Receipts';
import { RepeatingCosts } from './RepeatingCosts';
import styles from './expenses.module.css';
import returns from './returns.module.css';

/** An address with those of its parts that have a value. */
function address(path: string, parts: Record<string, string>) {
  const query = new URLSearchParams(Object.entries(parts).filter(([, value]) => value));
  return query.size ? `${path}?${query}` : path;
}

/**
 * What was spent in a range: by category, and each expense to look up, put right or remove. Under it
 * the costs that come back.
 */
export function Expenses({
  list,
  repeating,
  byCategory,
  properties,
  propertyId,
  unitId,
  path,
  params,
  adding = false,
}: {
  list: ExpenseList;
  /** Whatever the range is. */
  repeating: RepeatingView[];
  /** The totals of the whole range, the largest first. */
  byCategory: { category: string; label: string; amountCents: number }[];
  /** What an expense can be for. */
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
  const [open, setOpen] = useState<ExpenseView | 'new' | null>(adding ? 'new' : null);
  const [changing, setChanging] = useState<RepeatingView | null>(null);
  const { expenses, total, category, search } = list;
  const spent = byCategory.reduce((sum, { amountCents }) => sum + amountCents, 0);
  // One that nothing was spent on stays, or there would be no way to let go of it.
  const bars =
    category && !byCategory.some((entry) => entry.category === category)
      ? [...byCategory, { category, label: EXPENSE_CATEGORY_LABELS[category], amountCents: 0 }]
      : byCategory;
  const href = (over: Record<string, string>) =>
    address(path, { ...params, ...list.asked, ...over });
  const several = !propertyId && properties.length > 1;
  const homes = !several && !unitId && expenses.some(({ unitNumber }) => unitNumber);
  const described = expenses.some(({ vendor, description }) => vendor || description);
  const opened = open === 'new' ? undefined : (open ?? undefined);
  const its = repeating.find(({ id }) => id === opened?.repeatingCostId);
  /** The way to what was saved, unless it is right here: its month, on its property's page. */
  const elsewhere = (data: FormData) => {
    const [property, home, day, kind] = ['propertyId', 'unitId', 'occurredOn', 'category'].map(
      (name) => String(data.get(name) ?? ''),
    );
    const inList =
      !search &&
      (!propertyId || property === propertyId) &&
      (!unitId || home === unitId) &&
      (!category || kind === category) &&
      day >= list.from &&
      (!list.before || day < list.before);
    // Newest first: a page goes from the day of its first expense back to that of its last one.
    const stayed = open !== 'new' && open?.day === day;
    const onPage =
      stayed ||
      ((list.page === 1 || day < expenses[0].day) &&
        (list.page * list.size >= total || day >= expenses[expenses.length - 1].day));
    if (inList && onPage) return undefined;
    const its = home === unitId ? unitId : null;
    return { label: 'Show', href: costHref({ propertyId: property, unitId: its, day }) };
  };
  return (
    <>
      <Card flush id="expenses" className={returns.anchor}>
        <div className={cx('card-header', styles.head)}>
          <div className={returns.headTitle}>
            <h3>Expenses</h3>
            <span className="muted">{formatDollars(Math.round(spent) / 100)} total</span>
          </div>
          {(list.long || search) && (
            <SearchField defaultValue={search} placeholder="Search expenses" />
          )}
          <Button size="sm" icon="plus" onClick={() => setOpen('new')}>
            Add expense
          </Button>
        </div>
        {bars.length > 0 && (
          <ul
            className={cx(returns.barList, returns.twoColumns, styles.categories)}
            aria-label="Expenses by category"
          >
            {bars.map((entry) => {
              const share = spent > 0 ? (entry.amountCents / spent) * 100 : 0;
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
                      className={cx(returns.bar, returns.expenseBar)}
                      style={{ width: `${share}%` }}
                      aria-hidden="true"
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {expenses.length ? (
          <Table mobile="cards" className={styles.table} aria-label="Expenses">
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
              {expenses.map((expense) => {
                const { id, date, upcoming, vendor, description, unitNumber } = expense;
                const label = EXPENSE_CATEGORY_LABELS[expense.category];
                const place = several ? placeName(expense) : homes ? unitNumber : null;
                const amount = formatMoney(expense.amountCents);
                // The dot stays with the vendor when the line breaks.
                const about = [vendor, description].filter(Boolean).join('\u00a0· ');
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
                      {expense.receipts.map((receipt) => (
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
                        onClick={() => setOpen(expense)}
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
            {category || search ? 'No matches.' : 'No expenses this period.'}
          </p>
        )}
        <Pagination
          page={list.page}
          total={total}
          size={list.size}
          noun="expenses"
          scroll={false}
          href={(page) => href({ page: page > 1 ? String(page) : '' })}
        />
      </Card>
      {repeating.length > 0 && (
        <RepeatingCosts costs={repeating} several={several} homes={!unitId} edit={setChanging} />
      )}
      {open && (
        <ExpenseDialog
          expense={opened}
          repeating={its}
          change={() => {
            setOpen(null);
            setChanging(its ?? null);
          }}
          properties={properties}
          likely={{ propertyId, unitId }}
          afterwards={elsewhere}
          onClose={() => setOpen(null)}
        />
      )}
      {changing && (
        <RepeatingDialog
          cost={changing}
          properties={properties}
          onClose={() => setChanging(null)}
        />
      )}
    </>
  );
}
