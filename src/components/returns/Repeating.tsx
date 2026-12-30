import { Button, Card, CardHeader } from '@/components/ui';
import type { EntryKind } from '@/lib/expenses/entry';
import { INTERVAL_RATES } from '@/lib/expenses/repeating';
import { fullDay } from '@/lib/homes/look';
import { placeName } from '@/lib/homes/plan';
import { formatMoney } from '@/lib/ledger/statement';
import { unitName } from '@/lib/properties/format';
import { KINDS, labelOf, partyOf, type RepeatingEntry } from './kinds';
import styles from './mortgages.module.css';

/** The costs or the other income that come back: what is due next stands first. */
export function Repeating({
  kind,
  entries,
  several,
  homes,
  edit,
}: {
  kind: EntryKind;
  entries: RepeatingEntry[];
  /** They are of more than one property, or of its homes. */
  several: boolean;
  homes: boolean;
  edit: (entry: RepeatingEntry) => void;
}) {
  const title = KINDS[kind].repeating;
  return (
    <Card>
      <CardHeader title={title} />
      <ul className={styles.list} aria-label={title}>
        {entries.map((entry) => {
          const label = labelOf(entry);
          const name = several ? placeName(entry) : label;
          const home = homes && entry.unitNumber && unitName(entry.unitNumber);
          const about = partyOf(entry) ?? entry.description;
          const next = `Next ${fullDay(entry.nextOn)}`;
          const details = [several ? label : home, about, next].filter(Boolean);
          return (
            <li key={entry.id}>
              <span>
                <strong>{name}</strong>
                <small>{details.join(' · ')}</small>
              </span>
              <span className={styles.amount}>
                {formatMoney(entry.amountCents)} <small>{INTERVAL_RATES[entry.everyMonths]}</small>
              </span>
              <span className="row-end">
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Edit ${[name, ...details].join(', ')}`}
                  onClick={() => edit(entry)}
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
