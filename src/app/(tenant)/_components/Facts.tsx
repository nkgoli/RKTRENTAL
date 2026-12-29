import type { ReactNode } from 'react';
import { formatUsd, type RentPart } from '@/lib/ledger/core';
import { partText } from '@/lib/ledger/extras';
import styles from '../tenant.module.css';

/** What is what, in rows. */
export const Facts = ({ children }: { children: ReactNode }) => (
  <dl className={styles.facts}>{children}</dl>
);

export const Fact = ({ name, children }: { name: ReactNode; children: ReactNode }) => (
  <div>
    <dt>{name}</dt>
    <dd>{children}</dd>
  </div>
);

/** What comes with the rent each month: "Parking $50". */
export function MonthlyCharges<T extends RentPart>({
  extras,
  when,
  children,
}: {
  extras: readonly T[];
  /** What to say under each. */
  when?: (extra: T) => string;
  children?: ReactNode;
}) {
  return (
    <Fact name="Monthly charges">
      {extras.map((extra, index) => (
        <div key={index}>
          {partText(extra, formatUsd)}
          {when?.(extra) && <small>{when(extra)}</small>}
        </div>
      ))}
      {!extras.length && 'None'}
      {children}
    </Fact>
  );
}
