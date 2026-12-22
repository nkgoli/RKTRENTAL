import type { ReactNode } from 'react';
import { HomeArt, type HomeKind } from '../art/HomeArt';
import { cx } from './cx';

export function TrendChip({ warm, children }: { warm?: boolean; children: ReactNode }) {
  return <span className={cx('trend', warm && 'warm')}>{children}</span>;
}

export type SparklineTone = 'default' | 'ok' | 'warm';

/** Tiny area/line chart; colours come from `currentColor` via the .spark class. */
export function Sparkline({
  values,
  tone = 'default',
  label,
}: {
  values: number[];
  tone?: SparklineTone;
  label?: string;
}) {
  const w = 96;
  const h = 34;
  const pad = 3;
  const min = Math.min(...values);
  const span = Math.max(...values) - min || 1;
  const step = values.length > 1 ? w / (values.length - 1) : 0;
  const pts = values.map((v, i) => [
    +(i * step).toFixed(1),
    +(h - pad - ((v - min) / span) * (h - pad * 2)).toFixed(1),
  ]);
  const line = pts.map(([x, y]) => `${x},${y}`).join(' ');
  return (
    <svg
      className={cx('spark', tone !== 'default' && tone)}
      viewBox={`0 0 ${w} ${h}`}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      {pts.length > 0 && <polygon points={`0,${h} ${line} ${w},${h}`} />}
      <polyline points={line} />
    </svg>
  );
}

/** Circular percentage gauge; stroke and label colours inherit from the .ring class. */
export function OccupancyRing({
  value,
  warm,
  label,
}: {
  value: number;
  warm?: boolean;
  label?: string;
}) {
  const pct = Math.max(0, Math.min(100, value));
  const r = 20;
  const c = 2 * Math.PI * r;
  return (
    <div className={cx('ring', warm && 'warm')}>
      <svg viewBox="0 0 52 52" role="img" aria-label={label ?? `${Math.round(pct)}% occupied`}>
        <circle className="ring-track" cx="26" cy="26" r={r} fill="none" strokeWidth="6" />
        <circle
          className="ring-fill"
          cx="26"
          cy="26"
          r={r}
          fill="none"
          strokeWidth="6"
          strokeLinecap="round"
          strokeDasharray={`${((pct / 100) * c).toFixed(2)} ${c.toFixed(2)}`}
          transform="rotate(-90 26 26)"
        />
        <text x="26" y="30" textAnchor="middle" fontSize="12" fontWeight="700">
          {Math.round(pct)}%
        </text>
      </svg>
    </div>
  );
}

/** Overlapping initials; shows at most `max` and a "+N" chip for the rest. */
export function AvatarStack({ initials, max = 4 }: { initials: string[]; max?: number }) {
  const shown = initials.slice(0, max);
  const extra = initials.length - shown.length;
  return (
    <div className="avatar-stack">
      {shown.map((i, n) => (
        <span key={`${i}-${n}`} className={`av c${(n % 4) + 1}`}>
          {i}
        </span>
      ))}
      {extra > 0 && <span className="av more">+{extra}</span>}
    </div>
  );
}

export type CoverKind = HomeKind;

/** Property cover: a photo when `src` is given, otherwise the home drawn in its own colours. */
export function Cover({
  kind = 'apartment',
  src,
  seed = kind,
  children,
}: {
  kind?: CoverKind;
  src?: string;
  /** Picks the home's colours: pass the property's id. */
  seed?: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={cx('cover', `cover--${kind}`, src && 'has-img')}
      style={src ? { backgroundImage: `url("${src.replace(/"/g, '%22')}")` } : undefined}
    >
      {!src && <HomeArt className="art" seed={seed} kind={kind} />}
      {children}
    </div>
  );
}

export function CoverPill({ warm, children }: { warm?: boolean; children: ReactNode }) {
  return (
    <span className={cx('cover-pill', warm && 'warm')}>
      <i />
      {children}
    </span>
  );
}

export function CoverName({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="cover-name">
      <h3>{title}</h3>
      {subtitle && <span>{subtitle}</span>}
    </div>
  );
}
