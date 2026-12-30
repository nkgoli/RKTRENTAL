// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeReturns, portfolioReturns, recordedIn, type Year } from '@/lib/returns/core';
import { bucketSeries, monthsIn, resolvePeriod, yearlyTotals } from '@/lib/returns/period';

const mocks = vi.hoisted(() => ({ overview: vi.fn(), period: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => ({ organizationId: 'org', role: 'MANAGER' }),
}));
vi.mock('@/lib/returns/queries', () => ({
  loadReturnsOverview: mocks.overview,
  resolveReturnsPeriod: mocks.period,
}));
vi.mock('@/lib/returns/collected', () => ({ loadCollectionSeries: async () => [] }));
vi.mock('@/lib/metrics', () => ({ loadPropertyWorkspaceReturns: async () => null }));
vi.mock('@/lib/mortgages/service', () => ({ listMortgages: async () => [] }));
vi.mock('@/lib/expenses/service', () => ({
  countExpenses: async () => 0,
  listExpenses: async () => [],
}));
vi.mock('@/lib/expenses/repeats', () => ({
  enterDueCosts: async () => undefined,
  listRepeating: async () => [],
}));
vi.mock('@/lib/income/service', () => ({ countIncome: async () => 0, listIncome: async () => [] }));
vi.mock('@/lib/income/repeats', () => ({
  enterDueIncome: async () => undefined,
  listRepeatingIncome: async () => [],
}));
vi.mock('@/lib/properties/places', () => ({ entryProperties: async () => [] }));
vi.mock('@/app/(manager)/returns/actions', () => ({}));

import ReturnsPage from '@/app/(manager)/returns/page';

const period = resolvePeriod('12M', new Date('2026-12-23T18:00:00Z'));
const house = (propertyId: string, propertyName: string, first: string, year?: Year) => ({
  propertyId,
  propertyName,
  units: 1,
  occupied: 1,
  scheduledMonthlyRentCents: 200_000,
  metrics: computeReturns({
    incomeCents: 600_000,
    expensesCents: 0,
    purchasePriceCents: 30_000_000,
    downPaymentCents: 10_000_000,
    ...recordedIn(monthsIn(period), first),
    year,
  }),
});
const old = house('old', '18 Elm Street', '2020-01');
/** Let since October for $2,000 a month. */
const recent = house('new', 'Cedar House', '2026-10', {
  incomeCents: 2_400_000,
  expensesCents: 0,
  debtServiceCents: 0,
});

async function show(...properties: (typeof old)[]) {
  mocks.period.mockResolvedValue(period);
  mocks.overview.mockResolvedValue({
    properties,
    portfolio: {
      units: properties.length,
      occupied: properties.length,
      scheduledMonthlyRentCents: 0,
      metrics: portfolioReturns(properties.map(({ metrics }) => metrics)),
    },
    monthly: bucketSeries(period, new Map(), new Map()),
    yearly: yearlyTotals(new Map(), new Map(), period),
    expenseBreakdown: [],
    otherIncome: [],
  });
  render(await ReturnsPage({ searchParams: Promise.resolve({}) }));
  const table = screen.getByRole('table', { name: 'Returns by property' });
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      [...row.children].slice(4, 7).map((cell) => cell.textContent!.replace(/\s+/g, ' ').trim()),
    );
}

afterEach(cleanup);

describe('estimated rates on the returns page', () => {
  it('are marked, and explained once', async () => {
    // Cap rate, cash-on-cash and ROI, which adds 3% of the price.
    expect(await show(old, recent)).toEqual([
      ['2.0%', '6.0%', '15.0%'],
      ['≈8.0%', '≈24.0%', '≈33.0%'],
      ['≈5.0%', '≈15.0%', '≈24.0%'],
    ]);
    expect(screen.getByText('Partly estimated')).toBeTruthy();
    expect(document.body.textContent).toContain('≈ Estimated, with less than a year of records.');
  });

  it('are not mentioned where there are none', async () => {
    expect(await show(old, { ...old, propertyId: 'older' })).toEqual(
      Array(3).fill(['2.0%', '6.0%', '15.0%']),
    );
    expect(document.body.textContent).toContain('Rates are per year.');
    expect(document.body.textContent).not.toMatch(/≈|estimated/i);
  });
});
