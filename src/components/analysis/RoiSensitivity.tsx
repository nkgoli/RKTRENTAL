'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { AnalysisPayload } from '@/lib/analysis/contract';
import {
  calculateSensitivity,
  dollars,
  rate,
  sensitivityControls,
  type SensitivityControls,
  type SensitivityGrid,
} from '@/lib/analysis/projections';
import {
  breakevenContour,
  colorblindPalette,
  heatColor,
  heatPalette,
  type ChartValue,
} from '@/lib/analysis/chart-data';
import { ChartCard, chartColors, Check, Icon, MoreDetail } from './RoiChart';
import styles from './analysis.module.css';
import chartStyles from './projections.module.css';
import d from './detail-charts.module.css';

type Timeframe = 'year1' | 'stabilized' | 'year5';
type Metric = 'cashOnCash' | 'irr';
type Cell = SensitivityGrid['cells'][number][number];

const timeframes: { id: Timeframe; label: string; year: number }[] = [
  { id: 'year1', label: 'Year 1', year: 1 },
  { id: 'stabilized', label: 'Stabilized', year: 3 },
  { id: 'year5', label: 'Year 5', year: 5 },
];
const short = (v: number) => `${(v * 100).toFixed(1)}%`;
const cellText = (v: number) => {
  const p = v * 100;
  return `${Math.abs(p) >= 10 ? p.toFixed(0) : p.toFixed(1)}%`;
};
/** Pixels between two cells of the map. */
const CELL_GAP = 4;
const rentTick = (v: number) => `$${(v / 1000).toFixed(1)}K`;
const vacancyTick = (v: number) => `${Number(v.toFixed(2))}%`;

/** White or slate-900 text, whichever contrasts more with the cell. */
function ink(hex: string) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return (l + 0.05) / 0.05 > 1.05 / (l + 0.05) ? chartColors.ink : '#ffffff';
}

/**
 * C15 · Heatmap: rent across, vacancy up, a diverging scale centred on break-even, the base
 * cell outlined with a ● corner and a dashed break-even contour. Cells come from the engine;
 * unavailable cells stay grey and say why.
 */
function Heatmap({
  grid,
  value,
  reason,
  baseRent,
  baseVacancy,
  palette,
  showValues,
  valueLabel,
}: {
  grid: SensitivityGrid;
  value: (cell: Cell) => ChartValue;
  reason: (cell: Cell) => string | undefined;
  baseRent: number | undefined;
  baseVacancy: number | undefined;
  palette: typeof heatPalette;
  showValues: boolean;
  valueLabel: string;
}) {
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(650);
  const [active, setActive] = useState<{ row: number; col: number } | null>(null);
  const id = useId();
  useEffect(() => {
    if (!wrap.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry.contentRect.width > 0) setWidth(Math.round(entry.contentRect.width));
    });
    observer.observe(wrap.current);
    return () => observer.disconnect();
  }, []);
  const w = width;
  const narrow = w < 480;
  const h = narrow ? 340 : 420;
  const m = narrow
    ? { top: 8, right: 0, bottom: 48, left: 50 }
    : { top: 8, right: 0, bottom: 56, left: 64 };
  const cols = grid.rents.length;
  const rowsN = grid.vacancies.length;
  // matrix[row][col]: rows are vacancy (bottom = lowest), columns are rent.
  const matrix = grid.vacancies.map((_, v) => grid.rents.map((_, r) => value(grid.cells[r][v])));
  const finite = matrix.flat().filter((v): v is number => v != null && Number.isFinite(v));
  const min = finite.length ? Math.min(...finite) : 0;
  const max = finite.length ? Math.max(...finite) : 0;
  const innerW = Math.max(1, w - m.left - m.right);
  const innerH = h - m.top - m.bottom;
  const cellW = Math.max(1, (innerW - CELL_GAP * (cols - 1)) / cols);
  const cellH = Math.max(1, (innerH - CELL_GAP * (rowsN - 1)) / rowsN);
  const stepX = cellW + CELL_GAP;
  const stepY = cellH + CELL_GAP;
  const x = (col: number) => col * stepX;
  const y = (row: number) => innerH - row * stepY - cellH;
  const cxAt = (col: number) => x(col) + cellW / 2;
  const cyAt = (row: number) => y(row) + cellH / 2;
  const near = (a: number, b: number | undefined) => b != null && Math.abs(a - b) < 1e-6;
  const baseCol = grid.rents.findIndex((r) => near(r, baseRent));
  const baseRow = grid.vacancies.findIndex((v) => near(v, baseVacancy));
  const contour = breakevenContour(matrix);
  const hasContour = contour.some((run) => run.length > 1);
  const current =
    active == null
      ? null
      : {
          rent: grid.rents[active.col],
          vacancy: grid.vacancies[active.row],
          value: matrix[active.row][active.col],
          reason: reason(grid.cells[active.col][active.row]),
        };
  const zeroAt = min < 0 && max > 0 ? ((0 - min) / (max - min)) * 100 : null;
  const shade = (v: number) => heatColor(min, max, v, palette);
  // The base cell is the readout's resting state, so the box never sits empty.
  const shownCell =
    current ??
    (baseRow >= 0 && baseCol >= 0
      ? {
          rent: grid.rents[baseCol],
          vacancy: grid.vacancies[baseRow],
          value: matrix[baseRow][baseCol],
          reason: reason(grid.cells[baseCol][baseRow]),
        }
      : null);
  return (
    <div className={d.heat}>
      <div
        ref={wrap}
        className={d.heatPlot}
        role="group"
        tabIndex={0}
        aria-label={`${valueLabel} by monthly rent and vacancy rate. Use arrow keys to move between cells; exact values are also in the table.`}
        onKeyDown={(event) => {
          const at = active ?? { row: Math.max(0, baseRow), col: Math.max(0, baseCol) };
          const moves: Record<string, () => { row: number; col: number } | null> = {
            ArrowRight: () => ({ ...at, col: Math.min(cols - 1, at.col + (active ? 1 : 0)) }),
            ArrowLeft: () => ({ ...at, col: Math.max(0, at.col - (active ? 1 : 0)) }),
            ArrowUp: () => ({ ...at, row: Math.min(rowsN - 1, at.row + (active ? 1 : 0)) }),
            ArrowDown: () => ({ ...at, row: Math.max(0, at.row - (active ? 1 : 0)) }),
            Home: () => ({ ...at, col: 0 }),
            End: () => ({ ...at, col: cols - 1 }),
            Escape: () => null,
          };
          if (!moves[event.key]) return;
          event.preventDefault();
          setActive(moves[event.key]());
        }}
        onBlur={() => setActive(null)}
        onPointerLeave={(event) => {
          if (event.pointerType === 'mouse') setActive(null);
        }}
      >
        <svg viewBox={`0 0 ${w} ${h}`} width={w} height={h} role="img" aria-labelledby={`${id}-t`}>
          <title id={`${id}-t`}>{`${valueLabel} heatmap`}</title>
          <g transform={`translate(${m.left} ${m.top})`}>
            {matrix.map((row, r) =>
              row.map((v, c) => {
                const fill = v == null || !Number.isFinite(v) ? '#f4f5f8' : shade(v);
                const base = r === baseRow && c === baseCol;
                const isActive = active?.row === r && active.col === c;
                return (
                  <g
                    key={`${r}-${c}`}
                    onPointerEnter={() => setActive({ row: r, col: c })}
                    onPointerDown={() => setActive({ row: r, col: c })}
                  >
                    <rect
                      x={x(c)}
                      y={y(r)}
                      width={cellW}
                      height={cellH}
                      rx={4}
                      fill={fill}
                      stroke={base ? chartColors.primary : isActive ? chartColors.ink : 'none'}
                      strokeWidth={2}
                      className={d.cell}
                    />
                    {base && (
                      <g aria-hidden="true">
                        <circle cx={x(c) + 8} cy={y(r) + 8} r={3} fill={chartColors.primary} />
                      </g>
                    )}
                    {(showValues || v == null) && (
                      <text
                        x={x(c) + cellW / 2}
                        y={y(r) + cellH / 2}
                        className={d.cellValue}
                        fill={v == null ? chartColors.muted : ink(fill)}
                        fontSize={cellW > 60 ? 11 : 9}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        pointerEvents="none"
                      >
                        {v == null ? '—' : cellText(v)}
                      </text>
                    )}
                  </g>
                );
              }),
            )}
            {contour
              .filter((run) => run.length > 1)
              .map((run, k) => (
                <polyline
                  key={k}
                  className={d.contour}
                  points={run
                    .map((p) => {
                      const c0 = Math.floor(p.column);
                      const t = p.column - c0;
                      const px = cxAt(c0) + t * stepX;
                      return `${px},${cyAt(p.row)}`;
                    })
                    .join(' ')}
                />
              ))}
            {grid.rents.map((rent, c) => (
              <text
                key={`x-${c}`}
                className={d.tick}
                x={cxAt(c)}
                y={innerH + 18}
                textAnchor="middle"
              >
                {rentTick(rent)}
              </text>
            ))}
            {grid.vacancies.map((v, r) => (
              <text
                key={`y-${r}`}
                className={d.tick}
                x={-8}
                y={cyAt(r) + 4}
                textAnchor="end"
              >
                {vacancyTick(v)}
              </text>
            ))}
            <text
              className={d.axisTitle}
              x={innerW / 2}
              y={innerH + (narrow ? 40 : 44)}
              textAnchor="middle"
            >
              Monthly rent
            </text>
            <text
              className={d.axisTitle}
              transform={`translate(${narrow ? -40 : -54} ${innerH / 2}) rotate(-90)`}
              textAnchor="middle"
            >
              Vacancy
            </text>
          </g>
        </svg>
      </div>
      <p className={d.srOnly} aria-live="polite">
        {current
          ? `Monthly rent ${dollars(current.rent)}, vacancy ${current.vacancy}%: ${valueLabel} ${rate(current.value)}${current.value == null && current.reason ? `. ${current.reason}` : ''}${active?.row === baseRow && active?.col === baseCol ? ' (your assumptions)' : ''}`
          : ''}
      </p>
      <div className={d.scale}>
        {finite.length ? (
          <div className={d.gradient}>
            <b>{short(min)}</b>
            <span
              style={{
                background:
                  zeroAt == null
                    ? `linear-gradient(to right, ${shade(min)}, ${shade(max)})`
                    : `linear-gradient(to right, ${shade(min)}, ${palette.mid} ${zeroAt}%, ${shade(max)})`,
              }}
            >
              {zeroAt != null && (
                <i style={{ left: `${zeroAt}%` }}>
                  <em>0% break-even</em>
                </i>
              )}
            </span>
            <b>{short(max)}</b>
          </div>
        ) : (
          <small>No cell has a value for this metric.</small>
        )}
        <ul className={d.markers}>
          {baseRow >= 0 && baseCol >= 0 && (
            <li>
              <i data-kind="base" aria-hidden="true" />
              Your saved assumptions
            </li>
          )}
          {(baseRow < 0 || baseCol < 0) && (
            <li>Your saved rent or vacancy is outside these ranges.</li>
          )}
          {hasContour && (
            <li>
              <i data-kind="contour" aria-hidden="true" />
              Break-even line
            </li>
          )}
        </ul>
      </div>
      <div className={d.readout} aria-hidden="true">
        {shownCell && (
          <>
            <span>
              <small>Rent</small> <b>{rentTick(shownCell.rent)}</b>
            </span>
            <span>
              <small>Vacancy</small> <b>{vacancyTick(shownCell.vacancy)}</b>
            </span>
            <span data-result>
              <small>{valueLabel}</small>{' '}
              {shownCell.value == null ? (
                <b data-tone="muted">Unavailable</b>
              ) : (
                <b data-tone={shownCell.value < 0 ? 'red' : undefined}>{short(shownCell.value)}</b>
              )}
            </span>
            {shownCell.value == null && shownCell.reason && <small>{shownCell.reason}</small>}
          </>
        )}
      </div>
    </div>
  );
}

export function Sensitivity({
  payload,
  stale,
  saving,
}: {
  payload: AnalysisPayload;
  stale: boolean;
  saving: boolean;
}) {
  const [controls, setControls] = useState(() => sensitivityControls(payload));
  const initial = useMemo(() => {
    try {
      return { grid: calculateSensitivity(payload, sensitivityControls(payload)), error: '' };
    } catch (error) {
      return {
        grid: null,
        error: error instanceof Error ? error.message : 'Calculation unavailable',
      };
    }
  }, [payload]);
  const [calculation, setCalculation] = useState(initial);
  const [changed, setChanged] = useState(false);
  // The ranges behind the grid on screen; they differ from the defaults after a custom probe.
  const [applied, setApplied] = useState(() => sensitivityControls(payload));
  // New assumptions (an edit, a what-if, its reset or exit) recentre the grid on them and drop
  // any custom-range probe; display choices (metric, year, values, colours) are kept.
  const [source, setSource] = useState(payload);
  if (source !== payload) {
    setSource(payload);
    setControls(sensitivityControls(payload));
    setApplied(sensitivityControls(payload));
    setCalculation(initial);
    setChanged(false);
  }
  const [metric, setMetric] = useState<Metric>('cashOnCash');
  const [timeframe, setTimeframe] = useState<Timeframe>('year1');
  const [showValues, setShowValues] = useState(true);
  const [colorblind, setColorblind] = useState(false);
  const [ranges, setRanges] = useState(false);
  const rangesId = useId();
  const grid = stale || changed ? null : calculation.grid;
  const hold = payload.input.appreciationExit?.holdingPeriodYears ?? 0;
  const tf = metric === 'irr' ? null : timeframes.find((t) => t.id === timeframe)!;
  const label =
    metric === 'irr'
      ? 'Hold-period leveraged IRR'
      : tf!.id === 'year1'
        ? 'Year 1 cash-on-cash'
        : tf!.id === 'stabilized'
          ? 'Year 3 (stabilized) cash-on-cash'
          : 'Year 5 cash-on-cash';
  const value = (cell: Cell) =>
    metric === 'irr'
      ? cell.irr
      : timeframe === 'year1'
        ? cell.cashOnCash
        : timeframe === 'stabilized'
          ? cell.stabilized
          : cell.year5;
  const reason = (cell: Cell) =>
    metric === 'irr'
      ? cell.irrReason
      : timeframe === 'year1'
        ? cell.reason
        : timeframe === 'stabilized'
          ? cell.stabilizedReason
          : cell.year5Reason;
  const run = (next: SensitivityControls) => {
    try {
      setCalculation({ grid: calculateSensitivity(payload, next), error: '' });
      setApplied(next);
      setChanged(false);
    } catch (error) {
      setCalculation({
        grid: null,
        error: error instanceof Error ? error.message : 'Calculation unavailable',
      });
    }
  };
  const open = ranges || !!calculation.error;
  const rent = payload.input.income?.monthlyRent;
  const field = (key: keyof SensitivityControls, name: string, text: string, unit: '$' | '%') => (
    <label className={d.rangeField}>
      <span>{text}</span>
      <span data-unit={unit}>
        <input
          aria-label={name}
          inputMode="decimal"
          value={controls[key]}
          onChange={(e) => {
            setControls({ ...controls, [key]: e.target.value });
            setChanged(true);
          }}
        />
      </span>
    </label>
  );
  const steps = (key: 'rentSteps' | 'vacancySteps', name: string) => (
    <label className={d.rangeField}>
      <span>Steps: {controls[key]}</span>
      <input
        type="range"
        min={1}
        max={9}
        aria-label={name}
        value={Number(controls[key]) || 1}
        onChange={(e) => {
          setControls({ ...controls, [key]: e.target.value });
          setChanged(true);
        }}
      />
    </label>
  );
  const defaults = sensitivityControls(payload);
  const custom = (Object.keys(defaults) as (keyof SensitivityControls)[]).some(
    (k) => applied[k].trim() !== defaults[k].trim() && Number(applied[k]) !== Number(defaults[k]),
  );
  const whole = (v: number) => `$${Math.round(v).toLocaleString('en-US')}`;
  const span = grid
    ? `Rent ${whole(grid.rents[0])}–${whole(grid.rents.at(-1)!)}/mo (${grid.rents.length} values) · vacancy ${vacancyTick(grid.vacancies[0])}–${vacancyTick(grid.vacancies.at(-1)!)} (${grid.vacancies.length} values)`
    : null;
  const vacancy = payload.input.income?.vacancyRate;
  return (
    <ChartCard
      title={metric === 'irr' ? 'IRR sensitivity' : 'Cash-on-cash sensitivity'}
      subtitle={
        metric === 'irr' ? `${hold}-year hold, including the sale` : tf!.id === 'stabilized' ? 'Year 3' : undefined
      }
      tag={custom ? 'Custom ranges' : undefined}
    >
      <div className={d.heatControls}>
        <div className={d.heatChoice}>
          <label className={d.metric}>
            <span>Sensitivity metric</span>
            <select value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>
              <option value="cashOnCash">Cash-on-cash</option>
              <option value="irr">Hold-period leveraged IRR</option>
            </select>
          </label>
          <div className={d.metric}>
            <span aria-hidden="true">Year</span>
            <div className={d.toggle} role="group" aria-label="Sensitivity timeframe">
              {timeframes.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={metric !== 'irr' && timeframe === t.id}
                  disabled={metric === 'irr' || hold < t.year}
                  title={
                    metric === 'irr'
                      ? 'IRR always covers the whole hold'
                      : hold < t.year
                        ? `The holding period is ${hold} years`
                        : undefined
                  }
                  onClick={() => setTimeframe(t.id)}
                >
                  {t.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className={d.heatOptions}>
          <Check label="Show values" checked={showValues} onChange={setShowValues} />
          <Check label="Colorblind-safe" checked={colorblind} onChange={setColorblind} />
          <button
            type="button"
            className={d.customize}
            aria-expanded={open}
            aria-controls={rangesId}
            data-active={open || undefined}
            onClick={() => setRanges(!ranges)}
          >
            <Icon name="settings" size={14} />
            Customize ranges
          </button>
        </div>
      </div>
      {span && !open && <p className={d.span}>{span}</p>}
      <div id={rangesId} className={d.ranges} hidden={!open}>
        <header>
          <h3>Rent and vacancy ranges</h3>
          <button
            type="button"
            disabled={stale || saving}
            onClick={() => {
              setControls(defaults);
              run(defaults);
            }}
          >
            <Icon name="reset" size={12} />
            Reset to defaults
          </button>
        </header>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (stale || saving) return;
            run(controls);
          }}
        >
          <fieldset disabled={stale || saving}>
            <div className={d.rangeGrid}>
              <div>
                <h4>Monthly rent</h4>
                <div className={d.pair}>
                  {field('rentMin', 'Minimum rent ($ / month)', 'Min', '$')}
                  {field('rentMax', 'Maximum rent ($ / month)', 'Max', '$')}
                </div>
                {steps('rentSteps', 'Rent steps')}
                <small>
                  Saved assumption:{' '}
                  {rent == null ? 'Not set' : `$${rent.toLocaleString('en-US')}/mo`}
                </small>
              </div>
              <div>
                <h4>Vacancy rate</h4>
                <div className={d.pair}>
                  {field('vacancyMin', 'Minimum vacancy (%)', 'Min', '%')}
                  {field('vacancyMax', 'Maximum vacancy (%)', 'Max', '%')}
                </div>
                {steps('vacancySteps', 'Vacancy steps')}
                <small>Saved assumption: {vacancy == null ? 'Not set' : `${vacancy}%`}</small>
              </div>
            </div>
            <p>Temporary; your saved rent and vacancy don&apos;t change. 1–9 steps per axis.</p>
            <button type="submit">Update sensitivity</button>
          </fieldset>
        </form>
        {calculation.error && (
          <p role="alert" className={styles.error}>
            {calculation.error} Correct the ranges and try again.
          </p>
        )}
      </div>
      {grid ? (
        <>
          <Heatmap
            grid={grid}
            value={value}
            reason={reason}
            baseRent={payload.input.income?.monthlyRent}
            baseVacancy={payload.input.income?.vacancyRate}
            palette={colorblind ? colorblindPalette : heatPalette}
            showValues={showValues}
            valueLabel={metric === 'irr' ? 'Leveraged IRR' : 'Cash-on-cash'}
          />
          <MoreDetail summary="View exact grid">
            <div
              className={`${styles.table} ${chartStyles.exact} ${chartStyles.heat}`}
              role="region"
              tabIndex={0}
              aria-label="Sensitivity grid"
            >
              <table>
                <caption>{label} · percentages rounded to one decimal place</caption>
                <thead>
                  <tr>
                    <th scope="col">Monthly rent (USD)</th>
                    {grid.vacancies.map((v) => (
                      <th key={v} scope="col">
                        {v.toFixed(1)}% vacancy
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {grid.rents.map((r, ri) => (
                    <tr key={r}>
                      <th scope="row">{dollars(r)}</th>
                      {grid.cells[ri].map((cell, c) => {
                        const v = value(cell);
                        const base =
                          Math.abs(r - (payload.input.income?.monthlyRent ?? NaN)) < 1e-6 &&
                          Math.abs(grid.vacancies[c] - (payload.input.income?.vacancyRate ?? NaN)) <
                            1e-6;
                        return (
                          <td
                            key={c}
                            data-negative={v != null && v < 0}
                            className={base ? chartStyles.base : undefined}
                          >
                            {rate(v, 1)}
                            {base && <small>Base</small>}
                            {v === null && <small>{reason(cell)}</small>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </MoreDetail>
        </>
      ) : (
        <p className={d.paused}>
          {stale
            ? 'Sensitivity is paused until the assumptions flagged above are corrected.'
            : calculation.error
              ? 'No sensitivity grid for these ranges. Correct them and update again.'
              : 'Not applied yet. Press Update sensitivity to see results for these ranges.'}
        </p>
      )}
      <p className={d.caveat}>
        A model, not a market rent: check comparable rentals before changing rent.
      </p>
    </ChartCard>
  );
}
