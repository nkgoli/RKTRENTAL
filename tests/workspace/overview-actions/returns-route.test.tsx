import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { computeScopedReturns } from '@/lib/metrics/scoped';
import { resolvePeriod } from '@/lib/returns/period';

const mocks = vi.hoisted(() => ({
  property: vi.fn(),
  unit: vi.fn(),
  returns: vi.fn(),
  period: vi.fn(),
  mortgages: vi.fn(),
  places: vi.fn(),
  repeating: vi.fn(),
  expenses: vi.fn(),
  income: vi.fn(),
  returning: vi.fn(),
  notFound: vi.fn(() => {
    throw new Error('not found');
  }),
}));
vi.mock('next/navigation', () => ({
  notFound: mocks.notFound,
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock('@/lib/mortgages/service', () => ({ listMortgages: mocks.mortgages }));
vi.mock('@/lib/expenses/service', () => ({
  countExpenses: async () => 1,
  listExpenses: mocks.expenses,
}));
vi.mock('@/lib/expenses/repeats', () => ({
  enterDueCosts: async () => undefined,
  listRepeating: mocks.repeating,
}));
vi.mock('@/lib/income/service', () => ({
  countIncome: async () => 1,
  listIncome: mocks.income,
}));
vi.mock('@/lib/income/repeats', () => ({
  enterDueIncome: async () => undefined,
  listRepeatingIncome: mocks.returning,
}));
vi.mock('@/lib/properties/places', () => ({ entryProperties: mocks.places }));
vi.mock('@/app/(manager)/returns/actions', () => ({}));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => ({ organizationId: 'org', role: 'MANAGER' }),
}));
vi.mock('@/lib/properties/data', () => ({
  propertiesDb: (org: string) => {
    expect(org).toBe('org');
    return { getProperty: mocks.property, getUnit: mocks.unit };
  },
}));
vi.mock('@/lib/metrics', () => ({ loadPropertyWorkspaceReturns: mocks.returns }));
vi.mock('@/lib/returns/queries', () => ({ resolveReturnsPeriod: mocks.period }));
import PropertyReturnsPage from '@/app/(manager)/properties/[id]/returns/page';

const period = resolvePeriod('CUSTOM', new Date('2026-10-21T00:00:00Z'), {
  from: '2026-01',
  to: '2026-06',
});
const worth = {
  values: [],
  purchase: { purchasePriceCents: 30000000, downPaymentCents: 6000000 },
  standing: { valueCents: 30000000, owedCents: 24000000, equityCents: 6000000 },
};
const base = {
  property: {
    purchasePriceCents: 30000000,
    downPaymentCents: 6000000,
    loans: undefined,
    first: undefined,
  },
  units: [
    {
      id: 'u1',
      number: 'Townhome 1',
      status: 'OCCUPIED',
      monthlyRentCents: 165000,
      listedRentCents: 165000,
    },
  ],
  payments: [],
  expenses: [],
  period,
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.property.mockResolvedValue({ id: 'p1', name: 'Cedar Row' });
  mocks.unit.mockImplementation(async (_property, id) => (id === 'u1' ? { id: 'u1' } : null));
  mocks.period.mockResolvedValue(period);
  mocks.places.mockResolvedValue([
    { id: 'p1', name: 'Cedar Row', homes: [{ id: 'u1', name: 'Townhome 1' }] },
    { id: 'p2', name: 'Maple Court', homes: [] },
  ]);
  mocks.repeating.mockResolvedValue([]);
  mocks.expenses.mockResolvedValue([
    {
      id: 'e1',
      propertyId: 'p1',
      propertyName: 'Cedar Row',
      unitId: null,
      unitNumber: null,
      category: 'REPAIRS',
      amountCents: 12550,
      occurredOn: new Date('2026-05-04'),
      vendor: 'Lone Star Roofing',
      description: null,
      repeatingCostId: null,
      receipts: [],
    },
  ]);
  mocks.returning.mockResolvedValue([]);
  mocks.income.mockResolvedValue([
    {
      id: 'i1',
      propertyId: 'p1',
      propertyName: 'Cedar Row',
      unitId: null,
      unitNumber: null,
      category: 'LAUNDRY',
      amountCents: 24050,
      receivedOn: new Date('2026-05-08'),
      payer: null,
      description: 'Coins',
      repeatingIncomeId: null,
    },
  ]);
  mocks.mortgages.mockResolvedValue([
    {
      id: 'm1',
      propertyId: 'p1',
      lender: 'Lone Oak Bank',
      monthlyCents: 185000,
      firstPaymentOn: new Date('2022-03-01'),
      lastPaymentOn: null,
    },
  ]);
  mocks.returns.mockResolvedValue({
    worth,
    property: computeScopedReturns(base),
    units: [computeScopedReturns({ ...base, unitId: 'u1' })],
  });
});

describe('scoped report and analysis access', () => {
  it('renders whole-property reporting inside the workspace instead of redirecting', async () => {
    const html = renderToStaticMarkup(
      await PropertyReturnsPage({
        params: Promise.resolve({ id: 'p1' }),
        searchParams: Promise.resolve({ period: 'CUSTOM', from: '2026-01', to: '2026-06' }),
      }),
    );
    expect(html).toContain('Income statement');
    // On the last day of June, not today.
    expect(html).toContain('<h3>Value</h3><span class="muted">Jun 30, 2026</span>');
    expect(html).toContain('<dt>Value</dt><dd>$300,000</dd><dt>Loans</dt><dd>$240,000</dd>');
    expect(html).toContain('Compare with projections');
    expect(html).toContain(
      '/roi-analysis?property=p1&amp;view=actual&amp;period=CUSTOM&amp;from=2026-01&amp;to=2026-06',
    );
    expect(html).toContain('<strong>Lone Oak Bank</strong><small>Since Mar 2022</small>');
    expect(html).toContain('$1,850.00 <small>a month</small>');
    expect(html).toContain(
      'aria-label="Edit Repairs, $125.50, May 4, 2026">Edit</button>',
    );
    expect(mocks.unit).not.toHaveBeenCalled();
    expect(mocks.returns).toHaveBeenCalledWith('org', 'p1', period);
    expect(mocks.mortgages).toHaveBeenCalledWith('org', 'p1');
    expect(mocks.places).toHaveBeenCalledWith('org', { also: 'p1' });
    expect(mocks.expenses.mock.calls[0]![1]).toMatchObject({ propertyId: 'p1', unitId: undefined });
    expect(html).toContain('<dt>Operating expenses</dt>');
  });

  it('retains unit reporting and explains that projections use the whole property', async () => {
    const html = renderToStaticMarkup(
      await PropertyReturnsPage({
        params: Promise.resolve({ id: 'p1' }),
        searchParams: Promise.resolve({ unit: 'u1' }),
      }),
    );
    expect(html).toContain('Costs and income of the whole building are shared by rent.');
    expect(html).toContain('Projections cover the whole property.');
    // A value and a loan are of the whole property. What was spent can be for this home alone.
    expect(html).not.toContain('<h3>Value</h3>');
    expect(html).not.toContain('Lone Oak Bank');
    expect(html).toContain('Lone Star Roofing');
    const of = { propertyId: 'p1', unitId: 'u1' };
    expect(mocks.expenses.mock.calls[0]![1]).toMatchObject(of);
    expect(mocks.repeating).toHaveBeenCalledWith('org', of);
    expect(html).toContain('unit=u1&amp;period=YTD');
    expect(html).toContain('name="unit" value="u1"');
    expect(mocks.unit).toHaveBeenCalledWith('p1', 'u1');
  });

  it('names the home of a cost, unless it is the one that is shown', async () => {
    const [cost] = await mocks.expenses();
    mocks.expenses.mockResolvedValue([{ ...cost, unitId: 'u1', unitNumber: 'Townhome 1' }]);
    const columns = async (query: { unit?: string }) => {
      const html = renderToStaticMarkup(
        await PropertyReturnsPage({
          params: Promise.resolve({ id: 'p1' }),
          searchParams: Promise.resolve(query),
        }),
      );
      return [...html.matchAll(/<th scope="col"[^>]*>([^<]+)<\/th>/g)].map(([, name]) => name);
    };
    const all = await columns({});
    expect(all.slice(-5)).toEqual(['Date', 'Category', 'Details', 'Home', 'Amount']);
    expect((await columns({ unit: 'u1' })).slice(-4)).toEqual(all.slice(-5).toSpliced(3, 1));
  });

  it('lists what came in besides the rent where somebody asks for it', async () => {
    const show = async (query: Record<string, string>) =>
      renderToStaticMarkup(
        await PropertyReturnsPage({
          params: Promise.resolve({ id: 'p1' }),
          searchParams: Promise.resolve(query),
        }),
      );
    const range = { period: 'CUSTOM', from: '2026-01', to: '2026-06' };
    const costs = await show(range);
    const [here, ways] = ['/properties/p1/returns?', new URLSearchParams(range)];
    const other = `${here}${ways}&list=income`.replaceAll('&', '&amp;');
    expect(costs).toContain(`href="${other}">Other income</a>`);
    expect(mocks.income).not.toHaveBeenCalled();
    vi.clearAllMocks();

    const html = await show({ ...range, list: 'income', category: 'LAUNDRY', unit: 'u1' });
    const of = { propertyId: 'p1', unitId: 'u1' };
    expect(mocks.income.mock.calls[0]!.slice(0, 2)).toMatchObject([
      'org',
      { ...of, category: 'LAUNDRY', from: period.start, before: period.end },
    ]);
    expect(mocks.returning).toHaveBeenCalledWith('org', of);
    expect(mocks.expenses).not.toHaveBeenCalled();
    expect(html).toContain('aria-label="Edit Laundry, $240.50, May 8, 2026">Edit</button>');
    // Another range keeps the list, and the way back to the costs drops the category.
    expect(html).toContain('unit=u1&amp;list=income&amp;category=LAUNDRY&amp;period=YTD');
    expect(html).toContain(`href="${here}${ways}&unit=u1">Expenses</a>`.replaceAll('&', '&amp;'));
    // A cost's category says nothing about income.
    vi.clearAllMocks();
    await show({ list: 'income', category: 'REPAIRS' });
    expect(mocks.income.mock.calls[0]![1].category).toBeUndefined();
  });

  it('tells the rent from what else came in, and a home’s own from its share', async () => {
    const income = { label: 'Laundry', category: 'LAUNDRY', receivedOn: new Date('2026-05-08') };
    const units = [
      { ...base.units[0]!, id: 'u1' },
      { ...base.units[0]!, id: 'u2', monthlyRentCents: 495_000 },
    ];
    const statement = async (
      otherIncome: { unitId: string | null; amountCents: number }[],
      unit?: string,
    ) => {
      const input = {
        ...{ ...base, units },
        payments: [{ unitId: 'u1', amountCents: 165_000, paidAt: new Date('2026-05-02') }],
        otherIncome: otherIncome.map((one) => ({ ...income, ...one })),
      };
      mocks.returns.mockResolvedValue({
        worth,
        property: computeScopedReturns(input),
        units: [computeScopedReturns({ ...input, unitId: 'u1' })],
      });
      const html = renderToStaticMarkup(
        await PropertyReturnsPage({
          params: Promise.resolve({ id: 'p1' }),
          searchParams: Promise.resolve({ unit }),
        }),
      );
      const rows = [...html.matchAll(/<dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g)];
      return rows
        .map(([, name, sum]) => `${name} ${sum}`)
        .filter((row) => /income|rent/i.test(row));
    };
    const own = { unitId: 'u1', amountCents: 4_500 };
    const shared = { unitId: null, amountCents: 24_000 };
    const others = { unitId: 'u2', amountCents: 9_900 };
    expect(await statement([])).toEqual(['Rent collected $1,650']);
    expect(await statement([own, shared, others])).toEqual([
      'Rent collected $1,650',
      'Other income $384',
    ]);
    // It pays a quarter of the rent, and so it has a quarter of the laundry.
    expect(await statement([own, shared, others], 'u1')).toEqual([
      'Rent collected $1,650',
      'Other income $45',
      'Shared income $60',
    ]);
    expect(await statement([others], 'u1')).toEqual(['Rent collected $1,650']);
    // $45.40 and $60.40 are $106 together.
    const odd = [
      { unitId: 'u1', amountCents: 4_540 },
      { unitId: null, amountCents: 24_160 },
    ];
    expect((await statement(odd, 'u1')).slice(1)).toEqual([
      'Other income $45',
      'Shared income $61',
    ]);
  });

  it('shows a house as all of its property, whatever its address says', async () => {
    mocks.unit.mockResolvedValue({ id: 'u1', isImplicit: true });
    const html = renderToStaticMarkup(
      await PropertyReturnsPage({
        params: Promise.resolve({ id: 'p1' }),
        searchParams: Promise.resolve({ unit: 'u1' }),
      }),
    );
    expect(html).toContain('Lone Oak Bank');
    expect(html).not.toContain('are shared by rent');
    expect(mocks.expenses.mock.calls[0]![1]).toMatchObject({ propertyId: 'p1', unitId: undefined });
    // The page above it goes on being about the home.
    expect(html).toContain('name="unit" value="u1"');
  });

  it('tells what a home cost alone from its share of the building', async () => {
    const expense = { label: 'Repairs', category: 'REPAIRS', occurredOn: new Date('2026-05-04') };
    const units = [
      { ...base.units[0]!, id: 'u1' },
      { ...base.units[0]!, id: 'u2', monthlyRentCents: 495_000 },
    ];
    let html = '';
    const statement = async (
      expenses: { unitId: string | null; amountCents: number }[],
      query: { unit?: string } = { unit: 'u1' },
    ) => {
      const input = { ...base, units, expenses: expenses.map((one) => ({ ...expense, ...one })) };
      mocks.returns.mockResolvedValue({
        worth,
        property: computeScopedReturns(input),
        units: [computeScopedReturns({ ...input, unitId: 'u1' })],
      });
      html = renderToStaticMarkup(
        await PropertyReturnsPage({
          params: Promise.resolve({ id: 'p1' }),
          searchParams: Promise.resolve(query),
        }),
      );
      const rows = [...html.matchAll(/<dt>([^<]*)<\/dt><dd>([^<]*)<\/dd>/g)];
      return rows
        .map(([, name, sum]) => `${name} ${sum}`)
        .filter((row) => /cost|expens/i.test(row));
    };
    const [own, shared, others] = [
      { unitId: 'u1', amountCents: 12_000 },
      { unitId: null, amountCents: 100_000 },
      { unitId: 'u2', amountCents: 7_700 },
    ];
    expect(await statement([own, shared, others])).toEqual([
      'Own costs −$120',
      'Shared costs −$250',
    ]);
    // $123.60 and $250.60 are $374 together.
    const odd = [
      { unitId: 'u1', amountCents: 12_360 },
      { unitId: null, amountCents: 100_240 },
    ];
    expect(await statement(odd)).toEqual(['Own costs −$124', 'Shared costs −$250']);
    expect(await statement([shared])).toEqual(['Shared costs −$250']);
    expect(await statement([own])).toEqual(['Own costs −$120']);
    // Its categories stay with the home.
    expect(html).toContain(
      'href="/properties/p1/returns?period=CUSTOM&amp;from=2026-01&amp;to=2026-06&amp;unit=u1&amp;category=REPAIRS"',
    );
    expect(await statement([others])).toEqual(['Operating expenses −$0']);
    // Of a building it is all the same.
    expect(await statement([own, shared, others], {})).toEqual(['Operating expenses −$1,197']);
  });

  it('rejects a unit that does not belong to the selected property', async () => {
    await expect(
      PropertyReturnsPage({
        params: Promise.resolve({ id: 'p1' }),
        searchParams: Promise.resolve({ unit: 'another-property-unit' }),
      }),
    ).rejects.toThrow('not found');
  });
});
