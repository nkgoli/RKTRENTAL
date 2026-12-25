'use client';

import type { CSSProperties, MouseEvent } from 'react';
import { homesText } from '@/lib/homes/look';
import { STATE_NAMES, type StateCode } from '@/lib/lease-create/us-states';
import styles from './templates.module.css';

/** The states as tiles of one size, about where they are on a map. */
const MAP = [
  'AK .. .. .. .. .. .. .. .. .. .. ME',
  '.. .. .. .. .. .. .. .. .. .. VT NH',
  'WA ID MT ND MN WI .. MI .. NY MA ..',
  'OR NV WY SD IA IL IN OH PA NJ CT RI',
  'CA UT CO NE MO KY WV VA MD DE .. ..',
  '.. AZ NM KS AR TN NC SC DC .. .. ..',
  '.. .. .. OK LA MS AL GA .. .. .. ..',
  'HI .. .. TX .. .. .. .. FL .. .. ..',
];
/** Read out, and shown on a phone, in the order of their letters. */
export const TILES = MAP.flatMap((line, row) =>
  line.split(' ').map((code, column) => ({ code: code as StateCode, row, column })),
)
  .filter(({ code }) => code in STATE_NAMES)
  .sort((a, b) => a.code.localeCompare(b.code));

export function StateMap({
  chosen,
  homes,
  href,
  pick,
}: {
  chosen?: string;
  /** How many homes the landlord has in a state. */
  homes: ReadonlyMap<StateCode, number>;
  href: (state: StateCode) => string;
  pick: (event: MouseEvent, state: StateCode) => void;
}) {
  return (
    <ul className={styles.map}>
      {TILES.map(({ code, row, column }) => {
        const count = homes.get(code);
        const name = `${STATE_NAMES[code]}${count ? `, ${homesText(count)}` : ''}`;
        return (
          <li key={code} style={{ '--row': row + 1, '--column': column + 1 } as CSSProperties}>
            <a
              href={href(code)}
              data-from={code}
              data-mine={count ? '' : undefined}
              aria-current={chosen === code ? 'true' : undefined}
              aria-label={`${code}, ${name}`}
              title={name}
              onClick={(event) => pick(event, code)}
            >
              {code}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
