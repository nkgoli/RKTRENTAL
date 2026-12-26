import { Icon } from '@/components/shell/Icons';
import { cx } from '@/components/ui/cx';
import { addPath } from '@/lib/payments/paths';
import styles from '../tenant.module.css';
import { PayIcon } from './PayIcon';

/** The ways to a new one: its number is only entered on the provider's page. */
export function AddMethods({
  back,
  bankTakes,
  passFees,
  more,
}: {
  /** The page that asks for one. */
  back: string;
  bankTakes: string;
  passFees: boolean;
  /** They have some already, listed above this. */
  more: boolean;
}) {
  if (more)
    return (
      <div className={cx(styles.picks, styles.two)}>
        {(['ach', 'card'] as const).map((type) => (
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
  const about = { ach: `No fee · ${bankTakes}`, card: passFees ? '2.9% fee' : 'No fee' };
  return (
    <div className={styles.options}>
      {(['ach', 'card'] as const).map((type) => (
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
