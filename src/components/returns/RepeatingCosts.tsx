import { Button, Card, CardHeader } from '@/components/ui';
import { EXPENSE_CATEGORY_LABELS } from '@/lib/expenses/core';
import { INTERVAL_RATES } from '@/lib/expenses/repeating';
import type { RepeatingView } from '@/lib/expenses/view';
import { fullDay } from '@/lib/homes/look';
import { placeName } from '@/lib/homes/plan';
import { formatMoney } from '@/lib/ledger/statement';
import { unitName } from '@/lib/properties/format';
import styles from './mortgages.module.css';

/** The costs that come back: what is due next stands first. */
export function RepeatingCosts({
  costs,
  several,
  homes,
  edit,
}: {
  costs: RepeatingView[];
  /** They are of more than one property, or of its homes. */
  several: boolean;
  homes: boolean;
  edit: (cost: RepeatingView) => void;
}) {
  return (
    <Card>
      <CardHeader title="Repeating costs" />
      <ul className={styles.list} aria-label="Repeating costs">
        {costs.map((cost) => {
          const kind = EXPENSE_CATEGORY_LABELS[cost.category];
          const name = several ? placeName(cost) : kind;
          const home = homes && cost.unitNumber && unitName(cost.unitNumber);
          const about = cost.vendor ?? cost.description;
          const next = `Next ${fullDay(cost.nextOn)}`;
          const details = [several ? kind : home, about, next].filter(Boolean);
          return (
            <li key={cost.id}>
              <span>
                <strong>{name}</strong>
                <small>{details.join(' · ')}</small>
              </span>
              <span className={styles.amount}>
                {formatMoney(cost.amountCents)} <small>{INTERVAL_RATES[cost.everyMonths]}</small>
              </span>
              <span className="row-end">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Edit ${[name, ...details].join(', ')}`}
                  onClick={() => edit(cost)}
                >
                  Edit
                </Button>
              </span>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
