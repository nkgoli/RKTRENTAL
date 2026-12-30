'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Button, Card, Dots } from '@/components/ui';
import { mayOpen } from '@/lib/auth/areas';
import { fullDay } from '@/lib/homes/look';
import { signed } from '@/lib/money/look';
import type { MortgageView } from '@/lib/mortgages/view';
import type { EntryProperty } from '@/lib/properties/places';
import { amountOn, historyOf, type Standing } from '@/lib/worth/core';
import type { ValueRow } from '@/lib/worth/service';
import { amountText, gainText, type WorthView } from '@/lib/worth/view';
import { Latest } from '../look/Latest';
import look from '../look/look.module.css';
import { useMember } from '../shell/member';
import { cx } from '../ui/cx';
import { MortgageDialog } from './MortgageDialog';
import { ValueDialog } from './ValueDialog';
import mortgages from './mortgages.module.css';
import returns from './returns.module.css';
import styles from './values.module.css';

export type PropertyWorth = EntryProperty & { worth: WorthView };

/** What is being written down or put right: a value, or a loan of which too little is known. */
type Open = { value?: ValueRow; property?: EntryProperty } | { loan: MortgageView };

type Shown = {
  /** The day it is about, when that isn't today. */
  until?: string;
  loans: MortgageView[];
  open: (what: Open) => void;
};

/** What a property is worth, or each of them, and what of it is theirs. */
export function Values({
  properties,
  total,
  adding = false,
  ...shown
}: Omit<Shown, 'open'> & {
  properties: PropertyWorth[];
  /** All of them together. */
  total?: Standing & { known: number };
  /** Opens the form right away. */
  adding?: boolean;
}) {
  const [open, setOpen] = useState<Open | null>(adding ? {} : null);
  const several = properties.length > 1;
  const close = () => setOpen(null);
  return (
    <Card id="values" className={returns.anchor} flush={several}>
      <div className="card-header">
        <div className={mortgages.head}>
          <h3>{several ? 'Property values' : 'Value'}</h3>
          {shown.until && <span className="muted">{fullDay(shown.until)}</span>}
        </div>
        <Button size="sm" icon="plus" onClick={() => setOpen({})}>
          Add value
        </Button>
      </div>
      {several ? (
        <Table properties={properties} total={total} open={setOpen} {...shown} />
      ) : (
        <One property={properties[0]} open={setOpen} {...shown} />
      )}
      {open &&
        ('loan' in open ? (
          <MortgageDialog mortgage={open.loan} properties={properties} onClose={close} />
        ) : (
          <ValueDialog
            value={open.value}
            properties={open.property ? [open.property] : properties}
            onClose={close}
          />
        ))}
    </Card>
  );
}

/** What is owed, or the way to what is missing to tell that. */
function Owed({ standing, loans, open }: Pick<Shown, 'loans' | 'open'> & { standing: Standing }) {
  const missing = loans.find(({ owedCents }) => owedCents === null);
  if (standing.owedCents === null && missing)
    return (
      <button type="button" className={look.text} onClick={() => open({ loan: missing })}>
        Add loan amount
      </button>
    );
  return standing.owedCents ? signed(standing.owedCents) : '—';
}

const orNone = (cents: number | null) => (cents === null ? '—' : signed(cents));

/** Value, loans and equity of one property, and every value it had. */
function One({ property, until, loans, open }: Shown & { property: PropertyWorth }) {
  const who = useMember();
  const { standing, ...worth } = property.worth;
  const history = historyOf(worth).reverse();
  // Where the price is changed, by those who can.
  const priceAt = `/properties/${property.id}/edit`;
  const price = (does: 'Add' | 'Edit') =>
    mayOpen(who, priceAt) && (
      <Link className="btn btn-ghost btn-sm" aria-label={`${does} purchase price`} href={priceAt}>
        {does}
      </Link>
    );
  const entries = history.map((amount) => {
    const { value } = amount;
    const { title, about } = amountText(amount);
    const gain = !value && !until && gainText(amount, standing.valueCents);
    return (
      <Row
        key={value?.id ?? 'price'}
        title={title}
        details={[about, gain].filter(Boolean).join(' · ')}
        cents={amount.cents}
      >
        {value ? (
          <Button
            size="sm"
            variant="ghost"
            aria-label={`Edit value of ${title}`}
            onClick={() => open({ value })}
          >
            Edit
          </Button>
        ) : (
          price('Edit')
        )}
      </Row>
    );
  });
  const missing = !worth.purchase.purchasePriceCents && price('Add');
  if (missing)
    entries.push(
      <Row key="price" title="Purchase price">
        {missing}
      </Row>,
    );
  if (!entries.length) return <p className="muted">None entered.</p>;
  return (
    <>
      {history.length > 0 && (
        <dl className={cx(returns.statement, styles.sums)}>
          <dt>Value</dt>
          <dd>{orNone(standing.valueCents)}</dd>
          <dt>Loans</dt>
          <dd>
            <Owed standing={standing} loans={loans} open={open} />
          </dd>
          <dt>
            <strong>Equity</strong>
          </dt>
          <dd>
            <strong>{orNone(standing.equityCents)}</strong>
          </dd>
        </dl>
      )}
      <Latest className={mortgages.list} entries={entries} />
    </>
  );
}

function Row({
  title,
  details,
  cents,
  children,
}: {
  title: string;
  details?: string;
  cents?: number;
  /** Where it is changed. */
  children: ReactNode;
}) {
  return (
    <li>
      <span>
        <strong>{title}</strong>
        {details && (
          <small>
            <Dots items={details} />
          </small>
        )}
      </span>
      {cents !== undefined && <span className={mortgages.amount}>{signed(cents)}</span>}
      <span className="row-end">{children}</span>
    </li>
  );
}

function Table({
  properties,
  total,
  until,
  loans,
  open,
}: Shown & { properties: PropertyWorth[]; total?: Standing & { known: number } }) {
  return (
    <div className={returns.tableScroll} role="region" aria-label="Property values" tabIndex={0}>
      <table className={cx('table', returns.mobileValues)} aria-label="Property values">
        <thead>
          <tr>
            <th scope="col">Property</th>
            <th scope="col" className="num">
              Value
            </th>
            <th scope="col" className="num">
              Owed
            </th>
            <th scope="col" className="num">
              Equity
            </th>
            <th scope="col">
              <span className="sr-only">Change</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {properties.map(({ id, name, worth }) => {
            const { standing } = worth;
            const amount = amountOn(worth, until);
            const text = amount && amountText(amount);
            const value = amount?.value;
            return (
              <tr key={id}>
                <td>
                  <div className="cell-main">
                    <span>
                      <strong>{name}</strong>
                      {text && (
                        <small>
                          <Dots items={[text.title, text.about]} />
                        </small>
                      )}
                    </span>
                  </div>
                </td>
                <td className="num">{orNone(standing.valueCents)}</td>
                <td className="num">
                  <Owed
                    standing={standing}
                    loans={loans.filter(({ propertyId }) => propertyId === id)}
                    open={open}
                  />
                </td>
                <td className="num">
                  <strong>{orNone(standing.equityCents)}</strong>
                </td>
                <td className="end">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`${value ? 'Edit' : 'Add'} value of ${name}`}
                    onClick={() => open({ property: { id, name }, ...(value && { value }) })}
                  >
                    {value ? 'Edit' : 'Add'}
                  </Button>
                </td>
              </tr>
            );
          })}
          {total && (
            <tr className={styles.total}>
              <td>
                <div className="cell-main">
                  <span>
                    <strong>Portfolio</strong>
                    {total.known < properties.length && (
                      <small>
                        {total.known} of {properties.length} properties
                      </small>
                    )}
                  </span>
                </div>
              </td>
              <td className="num">
                <strong>{orNone(total.valueCents)}</strong>
              </td>
              <td className="num">
                <strong>{total.owedCents ? signed(total.owedCents) : '—'}</strong>
              </td>
              <td className="num">
                <strong>{orNone(total.equityCents)}</strong>
              </td>
              <td />
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
