'use client';

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { niceScale } from '@/lib/analysis/chart-data';
import { chartColors } from './RoiChart';
import c from './roi-chart.module.css';

function useWidth(initial = 660) {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(initial);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Arrow/Home/End/Escape over `count` items, shared by the scatter and the radar. */
function keyStep(event: KeyboardEvent, count: number, active: number | null) {
  const last = count - 1;
  const next =
    event.key === 'ArrowRight' || event.key === 'ArrowDown'
      ? Math.min(last, (active ?? -1) + 1)
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        ? Math.max(0, (active ?? count) - 1)
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? last
            : event.key === 'Escape'
              ? null
              : undefined;
  if (next !== undefined) event.preventDefault();
  return next;
}

export type ScatterPoint = {
  label: string;
  x: number;
  y: number;
  color: string;
  /** Point radius in px (default 6). */
  r?: number;
};

type Box = { x0: number; x1: number; y0: number; y1: number };
const overlaps = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
/** Approximate width of 12 px Inter text. */
const textWidth = (text: string) => text.length * 6.6 + 2;

/**
 * Risk vs return scatter (RealROI C20): X volatility %, Y annualized return %.
 * `refLines` mark an asset whose volatility is not measured (it has a return but no
 * honest x position). Every point is labelled directly; labels try right, left, above and
 * below their point and never sit on another label, point or reference line.
 */
export function ScatterChart({
  label,
  points,
  refLines = [],
  height = 256,
  xTitle = 'Volatility',
  yTitle = 'Annual return',
}: {
  label: string;
  points: ScatterPoint[];
  refLines?: { value: number; label: string; color: string }[];
  height?: number;
  xTitle?: string;
  yTitle?: string;
}) {
  const [wrap, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const id = useId();
  const narrow = width < 480;
  const xs = niceScale(
    points.map((p) => p.x),
    narrow ? 4 : 5,
  );
  const ys = niceScale([...points.map((p) => p.y), ...refLines.map((r) => r.value)], 5);
  const m = { top: 16, right: 0, bottom: 44, left: 52 };
  const iw = Math.max(1, width - m.left - m.right);
  const ih = height - m.top - m.bottom;
  const x = (v: number) => m.left + ((v - xs.min) / (xs.max - xs.min)) * iw;
  const y = (v: number) => m.top + ih - ((v - ys.min) / (ys.max - ys.min)) * ih;
  const point = active == null ? null : points[active];
  const spoken = point
    ? `${point.label}: volatility ${point.x.toFixed(1)}%, return ${point.y.toFixed(2)}%`
    : '';
  const radius = (p: ScatterPoint) => p.r ?? 6;
  const bounds: Box = { x0: m.left, x1: m.left + iw, y0: m.top - 6, y1: m.top + ih };
  const inside = (b: Box) =>
    b.x0 >= bounds.x0 && b.x1 <= bounds.x1 && b.y0 >= bounds.y0 && b.y1 <= bounds.y1;
  const textBox = (tx: number, baseline: number, w: number, anchor: 'start' | 'end' | 'middle') => {
    const x0 = anchor === 'start' ? tx : anchor === 'end' ? tx - w : tx - w / 2;
    return { x0, x1: x0 + w, y0: baseline - 11, y1: baseline + 3 };
  };
  // Obstacles: every point (with its ring), and each reference line.
  const taken: Box[] = [
    ...points.map((p) => {
      const r = radius(p) + 3;
      return { x0: x(p.x) - r, x1: x(p.x) + r, y0: y(p.y) - r, y1: y(p.y) + r };
    }),
    ...refLines.map((r) => ({ x0: m.left, x1: m.left + iw, y0: y(r.value) - 2, y1: y(r.value) + 2 })),
  ];
  const place = (
    text: string,
    candidates: { x: number; baseline: number; anchor: 'start' | 'end' | 'middle' }[],
  ) => {
    const w = textWidth(text);
    const boxes = candidates.map((c) => ({ ...c, box: textBox(c.x, c.baseline, w, c.anchor) }));
    const pick =
      boxes.find((c) => inside(c.box) && !taken.some((t) => overlaps(t, c.box))) ??
      boxes.find((c) => inside(c.box)) ??
      boxes[0];
    taken.push(pick.box);
    return pick;
  };
  const refLabels = refLines.map((r) => {
    const ry = y(r.value);
    return place(r.label, [
      { x: m.left + 4, baseline: ry - 6, anchor: 'start' },
      { x: m.left + iw - 4, baseline: ry - 6, anchor: 'end' },
      { x: m.left + 4, baseline: ry + 15, anchor: 'start' },
      { x: m.left + iw - 4, baseline: ry + 15, anchor: 'end' },
    ]);
  });
  const pointLabels = points.map((p) => {
    const px = x(p.x);
    const py = y(p.y);
    const r = radius(p);
    return place(p.label, [
      { x: px + r + 6, baseline: py + 4, anchor: 'start' },
      { x: px - r - 6, baseline: py + 4, anchor: 'end' },
      { x: px, baseline: py - r - 7, anchor: 'middle' },
      { x: px, baseline: py + r + 15, anchor: 'middle' },
    ]);
  });
  return (
    <div className={c.chart}>
      <div
        ref={wrap}
        className={c.plot}
        role="group"
        tabIndex={0}
        aria-label={`${label}. Use arrow keys to read each asset; exact values are also in the table.`}
        onKeyDown={(event) => {
          const next = keyStep(event, points.length, active);
          if (next !== undefined) setActive(next);
        }}
        onBlur={() => setActive(null)}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width="100%"
          height={height}
          role="img"
          aria-labelledby={`${id}-t`}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
        >
          <title id={`${id}-t`}>{label}</title>
          {xs.ticks.map((t) => (
            <g key={`x${t}`} className={c.grid}>
              <line x1={x(t)} x2={x(t)} y1={m.top} y2={m.top + ih} />
              <text
                x={x(t)}
                y={m.top + ih + 18}
                textAnchor={t === xs.ticks.at(-1) ? 'end' : 'middle'}
              >
                {`${t}%`}
              </text>
            </g>
          ))}
          {ys.ticks.map((t) => (
            <g key={`y${t}`} className={c.grid}>
              <line
                x1={m.left}
                x2={m.left + iw}
                y1={y(t)}
                y2={y(t)}
                data-zero={t === 0 || undefined}
              />
              <text x={m.left - 8} y={y(t) + 4} textAnchor="end">
                {`${t}%`}
              </text>
            </g>
          ))}
          <text className={c.ytitle} x={m.left + iw / 2} y={height - 4} textAnchor="middle">
            {xTitle}
          </text>
          <text
            className={c.ytitle}
            transform={`translate(10 ${m.top + ih / 2}) rotate(-90)`}
            textAnchor="middle"
          >
            {yTitle}
          </text>
          {refLines.map((r, k) => (
            <g key={r.label} className={c.refLine} style={{ color: r.color }}>
              <line x1={m.left} x2={m.left + iw} y1={y(r.value)} y2={y(r.value)} />
              <text x={refLabels[k].x} y={refLabels[k].baseline} textAnchor={refLabels[k].anchor}>
                {r.label}
              </text>
            </g>
          ))}
          <g className={c.reveal}>
            {points.map((p, i) => (
              <circle
                key={p.label}
                cx={x(p.x)}
                cy={y(p.y)}
                r={radius(p) + (active === i ? 1.5 : 0)}
                fill={p.color}
                stroke="#fff"
                strokeWidth={2}
                onPointerEnter={() => setActive(i)}
                onPointerDown={() => setActive(i)}
                style={{ cursor: 'pointer' }}
              />
            ))}
            {points.map((p, i) => (
              <text
                key={`l${p.label}`}
                className={c.pointLabel}
                x={pointLabels[i].x}
                y={pointLabels[i].baseline}
                textAnchor={pointLabels[i].anchor}
              >
                {p.label}
              </text>
            ))}
          </g>
        </svg>
        {point && (
          <div
            className={c.tooltip}
            aria-hidden="true"
            data-static={narrow || undefined}
            style={
              narrow
                ? undefined
                : {
                    transform:
                      x(point.x) > m.left + iw / 2
                        ? `translate(calc(${x(point.x) - 16}px - 100%), ${Math.max(4, y(point.y) - 40)}px)`
                        : `translate(${x(point.x) + 16}px, ${Math.max(4, y(point.y) - 40)}px)`,
                  }
            }
          >
            <strong>{point.label}</strong>
            <span>
              <em>Volatility</em>
              <b>{point.x.toFixed(1)}%</b>
            </span>
            <span>
              <em>Return</em>
              <b>{point.y.toFixed(2)}%</b>
            </span>
          </div>
        )}
      </div>
      <p className={c.srOnly} aria-live="polite">
        {spoken}
      </p>
    </div>
  );
}

export type RadarSeries = { label: string; color: string; values: (number | null)[] };

/**
 * Multi-dimensional comparison radar (RealROI C23), 0–100 per axis, with a soft fill.
 * Hover, tap or arrow keys read an axis. A `null` score leaves that vertex out (the shape
 * stays open with dashed edges) and reads "Not measured".
 */
export function RadarChart({
  label,
  axes,
  series,
  height = 320,
}: {
  label: string;
  axes: string[];
  series: RadarSeries[];
  height?: number;
}) {
  const [wrap, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const id = useId();
  const narrow = width < 480;
  const cx = width / 2;
  const cy = height / 2 + 4;
  const R = Math.max(40, Math.min(width / 2 - (narrow ? 56 : 80), height / 2 - 36));
  const angle = (i: number) => -Math.PI / 2 + (i * 2 * Math.PI) / axes.length;
  const pt = (i: number, v: number) =>
    [cx + (Math.cos(angle(i)) * (R * v)) / 100, cy + (Math.sin(angle(i)) * (R * v)) / 100] as const;
  const fmt = (v: number | null) => (v == null ? 'Not measured' : v.toFixed(0));
  const spoken =
    active == null
      ? ''
      : `${axes[active]}: ${series.map((s) => `${s.label} ${fmt(s.values[active])}`).join('; ')}`;
  return (
    <div className={c.chart}>
      <ul className={c.legend} aria-label={`${label} legend`}>
        {series.map((s) => (
          <li key={s.label}>
            <i
              data-kind={s.values.every((v) => v != null) ? 'bar' : 'dashed'}
              style={{ color: s.color }}
            />
            {s.label}
          </li>
        ))}
      </ul>
      <div
        ref={wrap}
        className={c.plot}
        role="group"
        tabIndex={0}
        aria-label={`${label}. Use arrow keys to read each dimension; scores are also in the table.`}
        onKeyDown={(event) => {
          const next = keyStep(event, axes.length, active);
          if (next !== undefined) setActive(next);
        }}
        onBlur={() => setActive(null)}
      >
        <svg
          viewBox={`0 0 ${width} ${height}`}
          width="100%"
          height={height}
          role="img"
          aria-labelledby={`${id}-t`}
          onPointerMove={(event) => {
            const box = event.currentTarget.getBoundingClientRect();
            const px = ((event.clientX - box.left) / (box.width || 1)) * width - cx;
            const py = ((event.clientY - box.top) / (box.height || 1)) * height - cy;
            const a = Math.atan2(py, px);
            let best = 0;
            let gap = Infinity;
            axes.forEach((_, i) => {
              const d = Math.abs(Math.atan2(Math.sin(a - angle(i)), Math.cos(a - angle(i))));
              if (d < gap) {
                gap = d;
                best = i;
              }
            });
            setActive(best);
          }}
          onPointerLeave={(e) => e.pointerType === 'mouse' && setActive(null)}
        >
          <title id={`${id}-t`}>{label}</title>
          {[20, 40, 60, 80, 100].map((ring) => (
            <polygon
              key={ring}
              points={axes.map((_, i) => pt(i, ring).join(',')).join(' ')}
              fill="none"
              stroke={chartColors.grid}
            />
          ))}
          {axes.map((axis, i) => {
            const [ex, ey] = pt(i, 100);
            const [lx, ly] = pt(i, 118);
            return (
              <g key={axis}>
                <line x1={cx} y1={cy} x2={ex} y2={ey} stroke={chartColors.grid} />
                <text
                  className={c.xtick}
                  x={lx}
                  y={ly + 4}
                  textAnchor={Math.abs(lx - cx) < 4 ? 'middle' : lx > cx ? 'start' : 'end'}
                  style={active === i ? { fontWeight: 600, fill: chartColors.ink } : undefined}
                >
                  {axis}
                </text>
              </g>
            );
          })}
          {/* Ring values, read along the bisector of the first two axes so they clear the
              axis labels; they match the 20-point rings drawn above. */}
          {[20, 40, 60, 80, 100].map((t) => {
            const a = angle(0) + Math.PI / axes.length;
            return (
              <text
                key={t}
                className={c.xtick}
                x={cx + (Math.cos(a) * (R * t)) / 100 + 3}
                y={cy + (Math.sin(a) * (R * t)) / 100 - 2}
                style={{ fontSize: 10 }}
              >
                {t}
              </text>
            );
          })}
          <g className={c.reveal}>
            {series.map((s) => {
              const complete = s.values.every((v) => v != null);
              const pts = s.values.map((v, i) => (v == null ? null : pt(i, v)));
              return (
                <g key={s.label}>
                  {complete ? (
                    <polygon
                      points={pts.map((p) => p!.join(',')).join(' ')}
                      fill={s.color}
                      fillOpacity={0.12}
                      stroke={s.color}
                      strokeWidth={2}
                      strokeLinejoin="round"
                    />
                  ) : (
                    pts.map((p, i) => {
                      const q = pts[(i + 1) % pts.length];
                      return p && q ? (
                        <line
                          key={i}
                          x1={p[0]}
                          y1={p[1]}
                          x2={q[0]}
                          y2={q[1]}
                          stroke={s.color}
                          strokeWidth={2}
                          strokeDasharray="5 4"
                        />
                      ) : null;
                    })
                  )}
                  {pts.map((p, i) =>
                    p ? (
                      <circle
                        key={i}
                        cx={p[0]}
                        cy={p[1]}
                        r={active === i ? 5 : complete ? 0 : 4}
                        fill={s.color}
                        stroke="white"
                        strokeWidth={2}
                      />
                    ) : null,
                  )}
                </g>
              );
            })}
          </g>
        </svg>
        {active != null && (
          <div
            className={c.tooltip}
            aria-hidden="true"
            data-static={narrow || undefined}
            style={narrow ? undefined : { transform: `translate(${width - 220}px, 8px)` }}
          >
            <strong>{axes[active]}</strong>
            {series.map((s) => (
              <span key={s.label}>
                <i data-kind="bar" style={{ color: s.color }} />
                <em>{s.label}</em>
                <b>{fmt(s.values[active])}</b>
              </span>
            ))}
          </div>
        )}
      </div>
      <p className={c.srOnly} aria-live="polite">
        {spoken}
      </p>
    </div>
  );
}
