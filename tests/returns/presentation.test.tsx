// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot } from 'react-dom/client';
import { IncomeExpenseChart } from '@/components/returns/IncomeExpenseChart';
import { RangePicker } from '@/components/returns/RangePicker';
import { cardSeries } from '@/components/returns/card-series';
import { propertyReportActivity } from '@/components/returns/report-activity';
import { computeScopedReturns } from '@/lib/metrics/scoped';
import { resolvePeriod } from '@/lib/returns/period';

const replace = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }));
afterEach(cleanup);
const now = new Date('2026-10-18T12:00:00Z');
const period = resolvePeriod('MTD', now);

describe('the change on the cards', () => {
  const day = new Date('2027-03-01T09:00:00Z');
  /** Seven months of $1,000 less $400, then what a test says for February and one day of March. */
  const year = (february: [number, number], march: [number, number] = [18_500, 0]) => {
    const before = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12', '2027-01'];
    const amounts: [string, number, number][] = [
      ...before.map((month): [string, number, number] => [month, 100_000, 40_000]),
      ['2027-02', ...february],
      ['2027-03', ...march],
    ];
    return amounts.map(([month, incomeCents, expensesCents]) => ({
      month,
      incomeCents,
      expensesCents,
    }));
  };
  const months = { granularity: 'month' } as const;

  it('compares whole months, not the one that has just begun', () => {
    expect(cardSeries(year([100_000, 40_000]), months, day)).toEqual({
      noi: { trend: null, spark: undefined },
      expenseRatio: { trend: null, spark: undefined },
    });
    const { noi, expenseRatio } = cardSeries(year([90_000, 45_000]), months, day);
    expect(noi.trend).toEqual({ label: '▼ 25%', warm: true });
    expect(noi.spark).toEqual([...Array<number>(7).fill(60_000), 45_000]);
    // 40% of the income went out, then 50%.
    expect(expenseRatio.trend).toEqual({ label: '▲ 25%', warm: true });
    expect(expenseRatio.spark).toEqual([...Array<number>(7).fill(0.4), 0.5]);
  });

  it('compares March once it is over, and says nothing without income', () => {
    const april = new Date('2027-04-02T09:00:00Z');
    const { noi } = cardSeries(year([100_000, 40_000], [100_000, 10_000]), months, april);
    expect(noi.trend).toEqual({ label: '▲ 50%', warm: false });
    expect(cardSeries(year([0, 45_000]), months, day).expenseRatio).toEqual({
      trend: null,
      spark: undefined,
    });
  });

  it('leaves out a quarter that is still running', () => {
    const quarters = [
      { month: '2027-Q1', incomeCents: 300_000, expensesCents: 100_000 },
      { month: '2027-Q2', incomeCents: 300_000, expensesCents: 80_000 },
      { month: '2027-Q3', incomeCents: 200_000, expensesCents: 80_000 },
    ];
    const september = new Date('2027-09-01T09:00:00Z');
    const { noi } = cardSeries(quarters, { granularity: 'quarter' }, september);
    expect(noi.trend?.label).toBe('▲ 10%');
  });
});

describe('returns presentation', () => {
  it('hydrates chart tooltips from server HTML without regenerating the report', async () => {
    const chart = (
      <IncomeExpenseChart
        rows={[{ month: '2026-10', incomeCents: 10001, expensesCents: 2345 }]}
        label="October report"
      />
    );
    const container = document.createElement('div');
    container.innerHTML = renderToString(chart);
    document.body.append(container);
    const errors: unknown[] = [];
    let root: ReturnType<typeof hydrateRoot>;
    await act(async () => {
      root = hydrateRoot(container, chart, { onRecoverableError: (error) => errors.push(error) });
    });
    expect(errors).toEqual([]);
    const plot = container.querySelector('[role="img"]')!;
    expect(plot.getAttribute('aria-label')).toBe('October report');
    expect(plot.textContent).toContain('Income$100.01');
    expect(plot.textContent).toContain('Expenses$23.45');
    await act(async () => root.unmount());
    container.remove();
  });
  it('offers exact cent amounts and negative NOI alongside the chart', () => {
    render(
      <IncomeExpenseChart
        rows={[{ month: '2026-10', incomeCents: 10001, expensesCents: 12345 }]}
        label="Elm: October 2026"
      />,
    );
    const row = screen.getByRole('row', { name: /Oct/ });
    expect(within(row).getByText('$100.01')).toBeTruthy();
    expect(within(row).getByText('$123.45')).toBeTruthy();
    expect(within(row).getByText('-$23.44')).toBeTruthy();
    expect(screen.getByText('View exact amounts')).toBeTruthy();
  });
  it('explains no activity without a misleading blank chart', () => {
    render(
      <IncomeExpenseChart
        rows={[{ month: '2026-10', incomeCents: 0, expensesCents: 0 }]}
        label="Empty"
      />,
    );
    expect(screen.getByText(/No recorded income or expenses/)).toBeTruthy();
    expect(screen.queryByRole('img')).toBeNull();
  });
  it('keeps the selected unit in preset and custom range requests', () => {
    render(
      <RangePicker
        period={period}
        basePath="/properties/elm/returns"
        extra={{ unit: 'unit-1' }}
        now={now}
      />,
    );
    expect(screen.getByRole('link', { name: '2Y' }).getAttribute('href')).toBe(
      '/properties/elm/returns?unit=unit-1&period=2Y',
    );
    fireEvent.click(screen.getByText('Custom dates'));
    const form = screen.getByRole('form', { name: 'Custom range' });
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-09' } });
    // Going on to the second date leaves the range alone until both are chosen.
    fireEvent.blur(screen.getByLabelText('From'), { relatedTarget: screen.getByLabelText('To') });
    expect(replace).not.toHaveBeenCalled();
    fireEvent.blur(screen.getByLabelText('To'));
    expect(replace).toHaveBeenCalledWith(
      '/properties/elm/returns?unit=unit-1&period=CUSTOM&from=2026-09&to=2026-10',
      { scroll: false },
    );
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull();
    fireEvent.change(screen.getByLabelText('To'), { target: { value: '2026-09' } });
    fireEvent.keyDown(screen.getByLabelText('To'), { key: 'Enter' });
    expect(replace).toHaveBeenLastCalledWith(
      '/properties/elm/returns?unit=unit-1&period=CUSTOM&from=2026-09&to=2026-09',
      { scroll: false },
    );
    expect(new FormData(form as HTMLFormElement).get('unit')).toBe('unit-1');
    expect(screen.getByRole('link', { name: 'MTD' }).getAttribute('aria-current')).toBe('true');
  });
  it('includes archived-unit income in property report charts without allocating expenses twice', () => {
    const input = {
      property: {
        purchasePriceCents: 10000000,
        downPaymentCents: 2000000,
        loans: undefined,
        first: '2026-10',
      },
      units: [
        {
          id: 'current',
          number: '1',
          status: 'OCCUPIED',
          monthlyRentCents: 100000,
          listedRentCents: null,
        },
        {
          id: 'archived',
          number: '2',
          status: 'ARCHIVED',
          monthlyRentCents: 0,
          listedRentCents: null,
        },
      ],
      payments: [
        { unitId: 'current', amountCents: 100000, paidAt: now },
        { unitId: 'archived', amountCents: 10001, paidAt: now },
      ],
      expenses: [{ category: 'REPAIRS', label: 'Repairs', amountCents: 2345, occurredOn: now }],
      period,
    };
    const result = propertyReportActivity({
      property: computeScopedReturns(input),
      units: input.units.map((u) => computeScopedReturns({ ...input, unitId: u.id })),
      unitFacts: [],
    });
    expect(result.monthly[0]).toMatchObject({ incomeCents: 110001, expensesCents: 2345 });
    expect(result.yearly[0]).toMatchObject({
      incomeCents: 110001,
      expensesCents: 2345,
      noiCents: 107656,
    });
  });
});
