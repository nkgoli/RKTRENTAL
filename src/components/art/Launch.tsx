import { HouseRocket } from './HouseRocket';
import styles from './art.module.css';

const ROOFS =
  'M0 190v-34l30-24 30 24v34Zm70 0v-52h44v52Zm54 0v-30l26-22 26 22v30Zm200 0v-34l30-24 30 24v34Zm70 0v-60h40v60Zm50 0v-30l28-23 28 23v30Z';
const LIT = [
  [24, 160],
  [79, 148],
  [95, 148],
  [79, 166],
  [144, 166],
  [348, 160],
  [402, 140],
  [418, 158],
  [466, 166],
];
/** x, y, radius and colour. */
const STARS: [number, number, number, string][] = [
  [38, 40, 2.4, '#ffd34d'],
  [92, 74, 1.6, '#fff'],
  [128, 28, 2, '#9dbdff'],
  [176, 92, 1.8, '#fff'],
  [196, 44, 2.4, '#fff'],
  [320, 30, 2, '#ffd34d'],
  [338, 88, 1.6, '#9dbdff'],
  [372, 22, 1.6, '#fff'],
  [474, 96, 2.2, '#fff'],
  [496, 34, 1.8, '#9dbdff'],
];
const SMOKE = [
  [172, 194, 18],
  [200, 188, 21],
  [230, 184, 22],
  [262, 180, 24],
  [294, 185, 22],
  [324, 189, 20],
  [350, 195, 17],
];

function Sky() {
  return (
    <>
      <rect width="520" height="190" fill="#133481" />
      <circle cx="424" cy="56" r="25" fill="#ffd98a" />
      <circle cx="415" cy="49" r="5" fill="#f3c169" />
      <circle cx="431" cy="64" r="7" fill="#f3c169" />
      {STARS.map(([cx, cy, r, fill]) => (
        <circle key={cx} cx={cx} cy={cy} r={r} fill={fill} />
      ))}
    </>
  );
}

/** The rocket on its way up over the rooftops, or still on the ground. */
export function Launch({ off }: { off: boolean }) {
  return (
    <div className={styles.launch} data-off={off || undefined} aria-hidden="true">
      <svg viewBox="0 0 520 190" preserveAspectRatio="xMidYMax slice" focusable="false">
        <Sky />
        <path d={ROOFS} fill="#2450b8" />
        {LIT.map(([x, y]) => (
          <rect key={`${x}-${y}`} x={x} y={y} width="10" height="11" rx="1.500" fill="#ffd98a" />
        ))}
      </svg>
      <HouseRocket flying={off} />
      <svg viewBox="0 0 520 190" preserveAspectRatio="xMidYMax slice" focusable="false">
        {SMOKE.map(([cx, cy, r]) => (
          <circle key={cx} cx={cx} cy={cy} r={r} fill="#fff" />
        ))}
      </svg>
    </div>
  );
}

/** The rocket somewhere it did not mean to be, for a page that is not there. */
export function Adrift() {
  return (
    <div className={styles.adrift} aria-hidden="true">
      <svg viewBox="0 0 520 190" preserveAspectRatio="xMidYMid slice" focusable="false">
        <Sky />
        <circle cx="96" cy="136" r="21" fill="#a384f5" />
        <path
          d="M66 146c-8 8 24 6 60-10s28-26 0-14"
          fill="none"
          stroke="#ffb327"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <path
          d="M128 172c60 8 92-18 82-44s-44-14-34 8 54 18 70-14"
          fill="none"
          stroke="#7fa5ff"
          strokeWidth="2.500"
          strokeLinecap="round"
          strokeDasharray="1 9"
        />
      </svg>
      <HouseRocket flying />
    </div>
  );
}
