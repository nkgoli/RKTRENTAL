import type { ReactNode } from 'react';
import { STATE_NAMES, type StateCode } from '@/lib/lease-create/us-states';
import { cx } from '../ui/cx';
import styles from './art.module.css';
import { HOME_LOOKS, type HomeLook, type Hue } from './hues';

type Motif = 'star' | 'sun' | 'peaks' | 'waves' | 'pines' | 'fields' | 'city';

/** A colour and a bit of landscape for each state. Our own designs, not the states' plates. */
const PLATES: Record<StateCode, [Hue, Motif]> = {
  AL: ['coral', 'fields'],
  AK: ['aqua', 'peaks'],
  AZ: ['coral', 'sun'],
  AR: ['mint', 'pines'],
  CA: ['sun', 'sun'],
  CO: ['blue', 'peaks'],
  CT: ['aqua', 'waves'],
  DE: ['blue', 'waves'],
  DC: ['grape', 'city'],
  FL: ['pink', 'sun'],
  GA: ['coral', 'fields'],
  HI: ['pink', 'waves'],
  ID: ['grape', 'peaks'],
  IL: ['blue', 'city'],
  IN: ['sun', 'fields'],
  IA: ['mint', 'fields'],
  KS: ['sun', 'sun'],
  KY: ['aqua', 'fields'],
  LA: ['grape', 'waves'],
  ME: ['mint', 'pines'],
  MD: ['coral', 'waves'],
  MA: ['blue', 'waves'],
  MI: ['aqua', 'waves'],
  MN: ['mint', 'pines'],
  MS: ['pink', 'waves'],
  MO: ['coral', 'fields'],
  MT: ['blue', 'peaks'],
  NE: ['sun', 'fields'],
  NV: ['grape', 'peaks'],
  NH: ['mint', 'pines'],
  NJ: ['sun', 'waves'],
  NM: ['coral', 'sun'],
  NY: ['blue', 'city'],
  NC: ['aqua', 'waves'],
  ND: ['pink', 'fields'],
  OH: ['coral', 'fields'],
  OK: ['sun', 'sun'],
  OR: ['mint', 'pines'],
  PA: ['grape', 'fields'],
  RI: ['aqua', 'waves'],
  SC: ['pink', 'sun'],
  SD: ['sun', 'peaks'],
  TN: ['coral', 'peaks'],
  TX: ['blue', 'star'],
  UT: ['coral', 'peaks'],
  VT: ['mint', 'pines'],
  VA: ['grape', 'peaks'],
  WA: ['aqua', 'pines'],
  WV: ['pink', 'peaks'],
  WI: ['mint', 'fields'],
  WY: ['blue', 'peaks'],
};

const STAR =
  'm0-15 4.400 9.900 10.800 1.100-8.100 7.200 2.400 10.500L0 8.200l-9.500 5.500 2.400-10.500-8.100-7.200 10.800-1.100Z';

const motifs: Record<Motif, (look: HomeLook) => ReactNode> = {
  star: ({ wall }) => (
    <>
      {[18, 114].map((x) => (
        <path key={x} d={STAR} fill={wall} transform={`translate(${x} 43) scale(.8)`} />
      ))}
      <path d="M0 62h132v10H0Z" fill={wall} opacity=".55" />
    </>
  ),
  sun: ({ wall, shade }) => (
    <>
      <circle cx="66" cy="68" r="27" fill={wall} opacity=".55" />
      <path
        d="M66 34V26M47 40l-5-7M85 40l5-7M33 54l-8-5M99 54l8-5M27 68h-9M105 68h9"
        stroke={shade}
        strokeOpacity=".55"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <path d="M0 64h132v8H0Z" fill={shade} opacity=".7" />
    </>
  ),
  peaks: ({ wall, shade }) => (
    <>
      <path d="M-6 72 26 34l24 30 24-34 28 36 14-18 24 24Z" fill={wall} opacity=".55" />
      <path
        d="m26 34 8.500 10.600-6-2-5 4-5.500-3Zm48-4 9 11.600-6-2-5.500 4.400-6-3Z"
        fill="#fff"
      />
      <path d="M0 65h132v7H0Z" fill={shade} opacity=".7" />
    </>
  ),
  waves: ({ wall, shade }) => (
    <>
      <path
        d="M0 54q8-8 16.500 0t16.500 0 16.500 0 16.500 0 16.500 0 16.500 0 16.500 0 16.500 0V72H0Z"
        fill={wall}
        opacity=".5"
      />
      <path
        d="M-8 64q8-7 16.500 0t16.500 0 16.500 0 16.500 0 16.500 0 16.500 0 16.500 0 16.500 0 16.500 0V72H-8Z"
        fill={shade}
        opacity=".75"
      />
    </>
  ),
  pines: ({ wall, shade }) => (
    <>
      {[8, 27, 105, 124].map((x, index) => (
        <path
          key={x}
          d={`M${x} ${index % 2 ? 36 : 28}l10 18h-5l8 16H${x - 13}l8-16h-5Z`}
          fill={index % 2 ? wall : shade}
          opacity=".7"
        />
      ))}
      <path d="M0 61h132v11H0Z" fill={shade} opacity=".75" />
    </>
  ),
  fields: ({ wall, shade }) => (
    <>
      <path d="M0 58q34-18 68-6t64-4v24H0Z" fill={wall} opacity=".5" />
      <path d="M0 66q40-12 74-4t58-3v13H0Z" fill={shade} opacity=".75" />
      <circle cx="112" cy="33" r="8" fill="#ffc64d" />
    </>
  ),
  city: ({ wall, shade }) => (
    <>
      <path d="M4 72V48h12V36h11v36Zm101 0V32h5v-6h4v6h4v14h10v26Z" fill={wall} opacity=".6" />
      <path d="M0 62h132v10H0Z" fill={shade} opacity=".75" />
    </>
  ),
};

export const plateHue = (state: StateCode | null): Hue => (state ? PLATES[state][0] : 'blue');

/** A licence plate for a state's lease, or a "USA" one for a lease that suits any state. */
export function StatePlate({
  state,
  plain,
  className,
}: {
  state: StateCode | null;
  /** Leaves the state's name off, for sizes where it could not be read. */
  plain?: boolean;
  className?: string;
}) {
  const [hue, motif]: [Hue, Motif] = state ? PLATES[state] : ['blue', 'star'];
  const look = HOME_LOOKS[hue];
  const name = state ? STATE_NAMES[state] : 'Any state';
  return (
    <svg
      className={cx(styles.plate, className)}
      viewBox="0 0 132 72"
      aria-hidden="true"
      focusable="false"
      data-plate={state ?? 'USA'}
    >
      <rect width="132" height="72" fill="#fff" />
      <rect width="132" height="72" fill={look.sky} opacity=".6" />
      {motifs[motif](look)}
      {!plain && (
        <text
          x="66"
          y="17"
          className={styles.plateName}
          fill={look.roof}
          {...(name.length > 13 ? { textLength: 82, lengthAdjust: 'spacingAndGlyphs' } : {})}
        >
          {name.toUpperCase()}
        </text>
      )}
      <text
        x="66"
        y={plain ? 50 : 54}
        className={styles.plateCode}
        fill={look.roof}
        fontSize={state ? 38 : 31}
      >
        {state ?? 'USA'}
      </text>
      <rect
        x="2.500"
        y="2.500"
        width="127"
        height="67"
        rx="10"
        fill="none"
        stroke={look.roof}
        strokeWidth="5"
      />
      <circle cx="15" cy="14" r="3.200" fill={look.roof} opacity=".55" />
      <circle cx="117" cy="14" r="3.200" fill={look.roof} opacity=".55" />
    </svg>
  );
}
