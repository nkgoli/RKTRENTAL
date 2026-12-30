// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { computeReturns, portfolioReturns, recordedIn, type Year } from '@/lib/returns/core';
import { bucketSeries, monthsIn, resolvePeriod, yearlyTotals } from '@/lib/returns/period';
import { standingOf, standingTogether, type Valued } from '@/lib/worth/core';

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
vi.mock('@/app/(manager)/returns/actions', () => ({
  saveValueAction: vi.fn(),
  removeValueAction: vi.fn(),
}));

import ReturnsPage from '@/app/(manager)/returns/page';

const period = resolvePeriod('12M', new Date('2026-12-23T18:00:00Z'));
const price = 30_000_000;
const house = (propertyId: string, propertyName: string, first: string, year?: Year) => ({
  worth: {
    values: [] as Valued[],
    purchase: { purchasePriceCents: price as number | null },
    standing: standingOf(price, 0),
  },
  propertyId,
  propertyName,
  units: 1,
  occupied: 1,
  scheduledMonthlyRentCents: 200_000,
  metrics: computeReturns({
    incomeCents: 600_000,
    expensesCents: 0,
    purchasePriceCents: price,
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

let asked: Record<string, string> = {};
async function show(...properties: (typeof old)[]) {
  mocks.period.mockResolvedValue(period);
  mocks.overview.mockResolvedValue({
    properties,
    portfolio: {
      units: properties.length,
      occupied: properties.length,
      scheduledMonthlyRentCents: 0,
      metrics: portfolioReturns(properties.map(({ metrics }) => metrics)),
      worth: { standing: standingTogether(properties.map(({ worth }) => worth.standing)) },
    },
    monthly: bucketSeries(period, new Map(), new Map()),
    yearly: yearlyTotals(new Map(), new Map(), period),
    expenseBreakdown: [],
    otherIncome: [],
  });
  render(await ReturnsPage({ searchParams: Promise.resolve(asked) }));
  const table = screen.getByRole('table', { name: 'Returns by property' });
  return within(table)
    .getAllByRole('row')
    .slice(1)
    .map((row) =>
      [...row.children].slice(4, 7).map((cell) => cell.textContent!.replace(/\s+/g, ' ').trim()),
    );
}

beforeEach(() => {
  // jsdom has no dialogs of its own.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  asked = {};
});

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

describe('what the properties are worth on the returns page', () => {
  /** Worth $400,000 today, and $20,000 more than a year ago. */
  const gained = (() => {
    const metrics = computeReturns({
      ...{ incomeCents: 600_000, expensesCents: 0 },
      ...{ purchasePriceCents: price, downPaymentCents: 10_000_000 },
      ...{ valueCents: 40_000_000, yearlyGainCents: 2_000_000 },
      ...recordedIn(monthsIn(period), '2020-01'),
    });
    return { ...old, metrics, worth: { ...old.worth, standing: standingOf(40_000_000, 0) } };
  })();
  const note = () => document.body.textContent!.replace(/\s+/g, ' ');
  const heading = () => screen.getByRole('columnheader', { name: 'ROI' }).title;

  it('says whether the gain in the ROI is known', async () => {
    // $6,000 and $20,000 on $100,000.
    expect(await show(gained)).toEqual(Array(2).fill(['1.5%', '6.0%', '26.0%']));
    expect(note()).toContain('ROI adds the yearly gain in value, and yield uses scheduled rent.');
    expect(heading()).toBe('Includes the yearly gain in value');
    cleanup();
    await show(gained, old);
    expect(note()).toContain('ROI adds the yearly gain in value, or 3% where it isn’t known,');
    cleanup();
    await show(old);
    expect(note()).toContain('ROI adds 3% yearly appreciation, and yield uses scheduled rent.');
    expect(heading()).toBe('Includes 3% yearly appreciation');
  });

  it('has each of them, and their sum', async () => {
    await show(gained, recent);
    const table = screen.getByRole('table', { name: 'Property values' });
    const rows = within(table).getAllByRole('row').slice(1);
    expect(rows.map((row) => row.children[1].textContent)).toEqual([
      '$400,000',
      '$300,000',
      '$700,000',
    ]);
    expect(rows[0].children[0].textContent).toContain('Purchase price');
    cleanup();
    // Of one of them it is a card with every value it had.
    asked = { property: 'old' };
    await show(gained, recent);
    expect(screen.queryByRole('table', { name: 'Property values' })).toBeNull();
    expect(screen.getByRole('heading', { name: 'Value' })).toBeTruthy();
  });

  it('asks for a value where the cap rate needs one', async () => {
    const metrics = computeReturns({
      ...{ incomeCents: 600_000, expensesCents: 0 },
      ...recordedIn(monthsIn(period), '2020-01'),
    });
    const worth = {
      values: [],
      purchase: { purchasePriceCents: null },
      standing: standingOf(null, 0),
    };
    asked = { property: 'old' };
    await show({ ...old, metrics, worth });
    const link = screen.getByRole('link', { name: 'Add property value' });
    expect(link.getAttribute('href')).toBe('/returns?period=12M&property=old&value=new#values');
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();
    asked.value = 'new';
    await show({ ...old, metrics, worth });
    expect(screen.getByRole('dialog', { name: 'Add value' })).toBeTruthy();
  });
});
