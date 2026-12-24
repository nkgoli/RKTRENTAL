import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { KpiCard } from '@/components/returns/KpiCard';
import { trendOf } from '@/components/returns/trend';
import { ProviderLogo } from '@/components/integrations/ProviderLogo';

describe('restyled page pieces', () => {
  it('renders a compact KPI card with trend chip, sparkline and ring and no icon tile', () => {
    const html = renderToStaticMarkup(
      <KpiCard
        label="Net operating income"
        value="$12,000.00"
        note="Income less expenses"
        trend="▲ 8%"
        spark={[1, 2, 3]}
        ring={64}
      />,
    );
    expect(html).toContain('class="card kpi stat"');
    expect(html).toContain('<div class="label">Net operating income</div>');
    expect(html).not.toContain('kpi-icon');
    expect(html).toContain('class="trend"');
    expect(html).toContain('<polyline');
    expect(html).toContain('64%');
  });

  it('omits the optional pieces when they are not given', () => {
    const html = renderToStaticMarkup(<KpiCard label="Cap rate" value="5.1%" />);
    expect(html).not.toContain('trend');
    expect(html).not.toContain('<polyline');
    expect(html).not.toContain('class="ring');
  });

  it('says how much more or less it is than before, and whether that is good', () => {
    expect(trendOf([100, 120])).toEqual({ label: '▲ 20%', warm: false });
    expect(trendOf([100, 80])).toEqual({ label: '▼ 20%', warm: true });
    expect(trendOf([100, 120], false)).toEqual({ label: '▲ 20%', warm: true });
    for (const values of [[0, 50], [NaN, 50], [50, NaN], [5]]) expect(trendOf(values)).toBeNull();
  });

  it('marks connected provider logos', () => {
    const on = renderToStaticMarkup(<ProviderLogo logo="S" connected />);
    const off = renderToStaticMarkup(<ProviderLogo logo="P" />);
    expect(on).toMatch(/class="[^"]*connected[^"]*"/);
    expect(off).not.toMatch(/connected/);
  });
});
