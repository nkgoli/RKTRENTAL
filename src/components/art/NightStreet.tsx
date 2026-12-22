import { Building, Tree, type HomeKind } from './HomeArt';
import { HouseRocket } from './HouseRocket';
import { HOME_LOOKS, type Hue } from './hues';
import styles from './art.module.css';

const HOMES: [Hue, HomeKind][] = [
  ['aqua', 'house'],
  ['coral', 'townhomes'],
  ['sun', 'house'],
  ['blue', 'apartment'],
  ['pink', 'house'],
  ['mint', 'townhomes'],
  ['grape', 'house'],
  ['coral', 'apartment'],
  ['sun', 'townhomes'],
];
/** How far apart the homes stand. */
const PLOT = 160;
/** x, y and radius, over a 1440 by 700 sky. The ones in the middle stay above the card. */
const STARS = [
  [70, 210, 2],
  [150, 90, 3],
  [236, 320, 2],
  [318, 150, 2],
  [402, 60, 3],
  [470, 250, 2],
  [560, 100, 2.5],
  [604, 140, 2],
  [668, 56, 2],
  [742, 118, 3],
  [806, 34, 2],
  [872, 96, 2],
  [930, 150, 2],
  [1016, 70, 3],
  [1078, 260, 2],
  [1160, 130, 2],
  [1238, 330, 3],
  [1300, 80, 2],
  [1372, 220, 2.5],
];

/** A street of the app's own homes at night, with the rocket overhead: behind the sign-in card. */
export function NightStreet() {
  return (
    <div className={styles.night} aria-hidden="true">
      <svg
        className={styles.stars}
        viewBox="0 0 1440 700"
        preserveAspectRatio="xMidYMin slice"
        focusable="false"
      >
        {STARS.map(([cx, cy, r], index) => (
          <circle key={cx} cx={cx} cy={cy} r={r} fill={index % 4 ? '#fff' : '#ffd34d'} />
        ))}
      </svg>
      <svg className={styles.moon} viewBox="0 0 60 60" focusable="false">
        <circle cx="30" cy="30" r="30" fill="#ffd98a" />
        <circle cx="19" cy="22" r="6" fill="#f3c169" />
        <circle cx="39" cy="39" r="8.500" fill="#f3c169" />
        <circle cx="37" cy="14" r="3.500" fill="#f3c169" />
      </svg>
      <HouseRocket flying />
      <svg
        className={styles.street}
        viewBox="0 0 1440 150"
        preserveAspectRatio="xMidYMax slice"
        focusable="false"
      >
        <path d="M0 118q180-34 380-10t420-6 640 8v40H0Z" fill="#0f2a6b" />
        {HOMES.map(([hue, kind], index) => (
          <g key={index} transform={`translate(${index * PLOT - 42} 0)`}>
            <Building look={HOME_LOOKS[hue]} kind={kind} variant={index % 3} />
            <Tree x={204} small={index % 2 === 0} />
          </g>
        ))}
        <path d="M0 135h1440v15H0Z" fill="#0b1f5c" />
      </svg>
    </div>
  );
}
