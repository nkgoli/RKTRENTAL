'use client';

import { useState } from 'react';
import { Button, Card } from '@/components/ui';
import { formatMoney } from '@/lib/ledger/statement';
import { signed } from '@/lib/money/look';
import type { MortgageView } from '@/lib/mortgages/view';
import type { EntryProperty } from '@/lib/properties/places';
import { MortgageDialog } from './MortgageDialog';
import styles from './mortgages.module.css';
import returns from './returns.module.css';

/** What is paid on the loans of one property, or of all of them. */
export function Mortgages({
  mortgages,
  properties,
  adding = false,
}: {
  mortgages: MortgageView[];
  /** What a mortgage can be for; with a single property there is nothing to choose. */
  properties: EntryProperty[];
  /** Opens the form right away. */
  adding?: boolean;
}) {
  const [open, setOpen] = useState<MortgageView | 'new' | null>(adding ? 'new' : null);
  const several = properties.length > 1;
  const running = mortgages.filter((mortgage) => mortgage.running);
  const cost = running.reduce((sum, { monthlyCents }) => sum + monthlyCents, 0);
  return (
    <Card id="mortgages" className={returns.anchor}>
      <div className="card-header">
        <div className={styles.head}>
          <h3>{several ? 'Mortgages' : 'Mortgage'}</h3>
          {running.length > 1 && <span className="muted">{formatMoney(cost)} a month</span>}
        </div>
        <Button size="sm" icon="plus" onClick={() => setOpen('new')}>
          Add mortgage
        </Button>
      </div>
      {mortgages.length ? (
        <ul className={styles.list}>
          {mortgages.map((mortgage) => {
            const name = several ? mortgage.propertyName : (mortgage.lender ?? 'Mortgage');
            const { owedCents } = mortgage;
            const details = [
              several && mortgage.lender,
              mortgage.term,
              owedCents && `${signed(owedCents)} owed`,
            ].filter(Boolean);
            return (
              <li key={mortgage.id} data-over={!mortgage.running || undefined}>
                <span>
                  <strong>{name}</strong>
                  {details.length > 0 && <small>{details.join(' · ')}</small>}
                </span>
                <span className={styles.amount}>
                  {formatMoney(mortgage.monthlyCents)} <small>a month</small>
                </span>
                <span className="row-end">
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Edit ${[name, ...details].join(', ')}`}
                    onClick={() => setOpen(mortgage)}
                  >
                    Edit
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="muted">None entered.</p>
      )}
      {open && (
        <MortgageDialog
          mortgage={open === 'new' ? undefined : open}
          properties={properties}
          onClose={() => setOpen(null)}
        />
      )}
    </Card>
  );
}
