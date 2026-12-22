import { cx } from '../ui/cx';
import styles from './art.module.css';

/** The mascot: a little house that is also a rocket. Its flame only burns while it is flying. */
export function HouseRocket({
  flying = false,
  className,
}: {
  flying?: boolean;
  className?: string;
}) {
  return (
    <svg
      className={cx(styles.rocket, className)}
      data-flying={flying || undefined}
      viewBox="0 0 64 88"
      aria-hidden="true"
      focusable="false"
    >
      <g className={styles.flame}>
        <path d="M22 63h20c1 9-4 13-10 24C26 76 21 72 22 63Z" fill="#ff8a3d" />
        <path d="M26.500 63h11c.5 6-2 8.500-5.500 15-3.500-6.500-6-9-5.500-15Z" fill="#ffd34d" />
      </g>
      <path d="M13 36C5 41 2 49 2 60l11-5Zm38 0c8 5 11 13 11 24l-11-5Z" fill="#f4583a" />
      <path d="M13 28 32 8l19 20v32H13Z" fill="var(--rocket-wall, #fff)" />
      <path d="M32 8l19 20v32H32Z" fill="var(--rocket-shade, #dfeaff)" />
      <path
        d="M8 32 32 6l24 26"
        fill="none"
        stroke="#245bea"
        strokeWidth="7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="32" cy="36" r="8.500" fill="#133481" />
      <circle cx="32" cy="36" r="6" fill="#b4f1ff" />
      <path d="M32 30v12M26 36h12" stroke="#133481" strokeWidth="1.800" />
      <path d="M26 60V52a6 6 0 0 1 12 0v8Z" fill="#245bea" />
      <circle cx="35.500" cy="55.500" r="1" fill="#ffd34d" />
      <path d="M18 60h28v4H18Z" fill="#133481" />
    </svg>
  );
}
