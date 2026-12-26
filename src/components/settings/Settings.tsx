import type { ReactNode } from 'react';
import { LocalTime } from '@/components/lease-document/LocalTime';
import { Icon, type IconName } from '@/components/shell/Icons';
import { Card } from '@/components/ui';
import styles from './settings.module.css';

/** An icon in the color of what it stands for. */
export const Tile = ({ icon, mark, small }: { icon: IconName; mark: string; small?: boolean }) => (
  <span className={small ? styles.small : styles.tile} data-mark={mark} aria-hidden="true">
    <Icon name={icon} />
  </span>
);

/** What can be switched on, one line each. */
export const SettingList = ({ label, children }: { label: string; children: ReactNode }) => (
  <Card flush>
    <ul className={styles.list} aria-label={label}>
      {children}
    </ul>
  </Card>
);

/** One of them, with its switch at the end of the line. */
export const Setting = ({
  icon,
  mark,
  name,
  when,
  since,
  children,
}: {
  icon: IconName;
  mark: string;
  name: string;
  /** When it happens, or how, in a few words. */
  when: ReactNode;
  /** Since when it does, where it matters. */
  since?: string | null;
  children: ReactNode;
}) => (
  <li>
    <Tile icon={icon} mark={mark} />
    <span className={styles.what}>
      <strong>{name}</strong> <span className={styles.dot}>· </span>
      <span className={styles.when}>{when}</span>
      {since && (
        <>
          <span className={styles.dot}> · </span>
          <span className={styles.when}>
            since <LocalTime value={since} dateOnly />
          </span>
        </>
      )}
    </span>
    {children}
  </li>
);
