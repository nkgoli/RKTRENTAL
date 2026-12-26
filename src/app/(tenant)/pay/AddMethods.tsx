import { Icon } from '@/components/shell/Icons';
import { cx } from '@/components/ui/cx';
import { percent } from '@/lib/payments/card-fee';
import type { MethodOffer } from '@/lib/payments/methods';
import { addPath } from '@/lib/payments/paths';
import styles from '../tenant.module.css';
import { PayIcon } from './PayIcon';

/** The ways to a new one: its number is only entered on the provider's page. */
export function AddMethods({
  back,
  offer: { takes, bankTakes },
  feeRate,
  more,
}: {
  /** The page that asks for one. */
  back: string;
  offer: MethodOffer;
  /** What a credit card costs on top, in hundredths of a percent. */
  feeRate: number;
  /** They have some already, listed above this. */
  more: boolean;
}) {
  if (!takes.length) return null;
  if (more)
    return (
      <div className={cx(styles.picks, takes.length > 1 ? styles.two : styles.one)}>
        {takes.map((type) => (
          <a
            key={type}
            className="btn btn-secondary"
            href={addPath(type, back)}
            aria-label={type === 'card' ? 'Add a card' : 'Add a bank account'}
          >
            <Icon name="plus" size={18} />
            {type === 'card' ? 'Card' : 'Bank account'}
          </a>
        ))}
      </div>
    );
  const about = {
    ach: `No fee · ${bankTakes}`,
    card: feeRate ? `No fee for debit, ${percent(feeRate)} for credit` : 'No fee',
  };
  return (
    <div className={styles.options}>
      {takes.map((type) => (
        <a key={type} className={styles.option} href={addPath(type, back)}>
          <PayIcon name={type} />
          <span>
            <b>{type === 'card' ? 'Add a card' : 'Add a bank account'}</b>
            <small>{about[type]}</small>
          </span>
          <Icon name="plus" size={20} />
        </a>
      ))}
    </div>
  );
}
