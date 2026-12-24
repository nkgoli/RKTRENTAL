export type Trend = { label: string; warm: boolean };

/** The change between the last two points; null when there is none or it can't be worked out. */
export function trendOf(values: readonly number[], goodWhenUp = true): Trend | null {
  if (values.length < 2) return null;
  const prev = values[values.length - 2]!;
  const last = values[values.length - 1]!;
  if (!prev || Number.isNaN(last)) return null;
  const pct = Math.round(((last - prev) / Math.abs(prev)) * 100);
  if (pct === 0) return null;
  return {
    label: `${pct > 0 ? '▲' : '▼'} ${Math.abs(pct)}%`,
    warm: goodWhenUp ? pct < 0 : pct > 0,
  };
}
