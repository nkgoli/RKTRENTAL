import type { StateCode } from '@/lib/lease-create/us-states';
import { cx } from '../ui/cx';
import styles from './art.module.css';
import type { Hue } from './hues';

/** The colour a state keeps wherever its lease appears. */
const PLATE_HUES: Record<StateCode, Hue> = {
  AL: 'coral',
  AK: 'aqua',
  AZ: 'coral',
  AR: 'mint',
  CA: 'sun',
  CO: 'blue',
  CT: 'aqua',
  DE: 'blue',
  DC: 'grape',
  FL: 'pink',
  GA: 'coral',
  HI: 'pink',
  ID: 'grape',
  IL: 'blue',
  IN: 'sun',
  IA: 'mint',
  KS: 'sun',
  KY: 'aqua',
  LA: 'grape',
  ME: 'mint',
  MD: 'coral',
  MA: 'blue',
  MI: 'aqua',
  MN: 'mint',
  MS: 'pink',
  MO: 'coral',
  MT: 'blue',
  NE: 'sun',
  NV: 'grape',
  NH: 'mint',
  NJ: 'sun',
  NM: 'coral',
  NY: 'blue',
  NC: 'aqua',
  ND: 'pink',
  OH: 'coral',
  OK: 'sun',
  OR: 'mint',
  PA: 'grape',
  RI: 'aqua',
  SC: 'pink',
  SD: 'sun',
  TN: 'coral',
  TX: 'blue',
  UT: 'coral',
  VT: 'mint',
  VA: 'grape',
  WA: 'aqua',
  WV: 'pink',
  WI: 'mint',
  WY: 'blue',
};

export const plateHue = (state: StateCode | null): Hue => (state ? PLATE_HUES[state] : 'blue');

/** A state's initials on its colour, or "US" for a lease that suits any state. */
export function StatePlate({ state, className }: { state: StateCode | null; className?: string }) {
  return (
    <svg
      className={cx(styles.plate, className)}
      viewBox="0 0 132 72"
      data-hue={plateHue(state)}
      aria-hidden="true"
      focusable="false"
    >
      <rect width="132" height="72" rx="14" />
      <text x="66" y="48">
        {state ?? 'US'}
      </text>
    </svg>
  );
}
