import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CollectionChart } from '@/components/returns/CollectionChart';
import { axisLabels, axisUsd, labelIndexes, niceTicks } from '@/components/charts/ColumnChart';

describe('collection chart accessible amounts', () => {
  it('offers exact amounts for every month without relying on hover or color', () => {
    const months = Array.from({ length: 24 }, (_, i) => ({
      key: `${2025 + Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`,
      label: 'Month',
      dueCents: 100_000,
      collectedCents: i === 23 ? 75_000 : 100_000,
    }));
    const html = renderToStaticMarkup(<CollectionChart months={months} />);
    expect(html).toContain('View monthly amounts');
    expect(html).toContain('Received</th>');
    expect(html.match(/scope="row"/g)).toHaveLength(24);
    expect(html).toContain('$750');
    expect(html).toContain('· to date');
    expect(html.match(/data-partial="true"/g)).toHaveLength(1);
    // The paler column is named, so half a month does not look like missing rent.
    expect(html).toMatch(/<\/i>Dec to date<\/li>/);
    // Money can come in for another month or a deposit, so the two don't give what is still open.
    expect(html).toContain('Rent due</th>');
    expect(html).not.toContain('Outstanding');
  });

  it('says that a month is still running only while it is', () => {
    const months = ['2026-09', '2026-10'].map((key) => ({
      key,
      label: 'Month',
      dueCents: 100_000,
      collectedCents: 90_000,
    }));
    const running = renderToStaticMarkup(<CollectionChart months={months} />);
    expect(running).toContain('Oct ’26 · to date');
    const over = renderToStaticMarkup(<CollectionChart months={months} running={false} />);
    expect(over).not.toContain('to date');
    expect(over).not.toContain('data-partial="true"');
  });

  it('explains unavailable series and never draws invalid geometry', () => {
    const html = renderToStaticMarkup(<CollectionChart months={[]} />);
    expect(html).toContain('No collection data for this range');
    expect(html).not.toContain('NaN');
    expect(html).not.toContain('Infinity');
  });

  it('scales columns against rounded ticks and names the plot', () => {
    const html = renderToStaticMarkup(
      <CollectionChart
        months={[
          { key: '2026-09', label: 'Sep', dueCents: 200_000, collectedCents: 100_000 },
          { key: '2026-10', label: 'Oct', dueCents: 200_000, collectedCents: 150_000 },
        ]}
      />,
    );
    // Ticks 0 / $500 / $1K / $1.5K / $2K: $1,000 collected is half the plot, $1,500 three quarters.
    expect(html).toContain('height:50%');
    expect(html).toContain('height:75%');
    expect(html.match(/data-series="collected"/g)).toHaveLength(2);
    for (const tick of ['$0', '$1K', '$2K']) expect(html).toContain(`>${tick}</span>`);
    expect(html).toContain('aria-label="Payments received against rent due, 2 months"');
  });
});

describe('column chart scale helpers', () => {
  it('writes every axis label so that it reads back as its own amount', () => {
    const read = (label: string) =>
      parseFloat(label.slice(1)) * (label.endsWith('M') ? 1e6 : label.endsWith('K') ? 1e3 : 1);
    for (const highest of [400, 950, 1_200, 1_800, 3_300, 9_600, 45_000, 96_000, 950_000, 9.5e6])
      for (const tick of niceTicks(highest * 100)) expect(read(axisUsd(tick))).toBe(tick / 100);
    expect(niceTicks(180_000).map(axisUsd)).toEqual(['$0', '$500', '$1K', '$1.5K', '$2K']);
  });

  it('rounds the axis to readable steps', () => {
    expect(niceTicks(133_210)).toEqual([0, 50_000, 100_000, 150_000]);
    expect(niceTicks(2_000)).toEqual([0, 500, 1_000, 1_500, 2_000]);
    expect(niceTicks(0)).toEqual([0, 1]);
  });

  it('thins axis labels on long ranges but keeps the latest', () => {
    expect([...labelIndexes(6)]).toHaveLength(6);
    const long = labelIndexes(60);
    expect(long.size).toBeLessThanOrEqual(8);
    expect(long.has(59)).toBe(true);
  });

  it('names the year once, whichever labels there is room for', () => {
    const months = Array.from({ length: 24 }, (_, i) => ({
      label: `M${(i % 12) + 1}`,
      year: i < 12 ? '2025' : '2026',
    }));
    const text = (limit?: number) => axisLabels(months, limit).filter(Boolean).join(' ');
    expect(text()).toBe('M3 ’25 M6 M9 M12 M3 ’26 M6 M9 M12');
    expect(text(4)).toBe('M6 ’25 M12 M6 ’26 M12');
    expect(axisLabels(months.map(({ label }) => ({ label }))).join('')).not.toContain('’');
  });
});
