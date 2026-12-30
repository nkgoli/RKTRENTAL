import { describe, expect, it } from 'vitest';
import { EXPENSE_CATEGORIES } from '@/lib/expenses/core';
import {
  addUp,
  depreciationOf,
  interestOf,
  lineOf,
  sheetOf,
  sheetsOf,
  yearBeside,
  yearFrom,
  type Sheet,
} from '@/lib/taxes/core';
import { book, loan, TODAY } from './sample';

const amounts = ({ lines }: Sheet) => lines.map(({ line, cents }) => [line, cents]);

describe('the lines of a year', () => {
  const year = { ADVERTISING: 1, TRAVEL: 2, CLEANING: 3, COMMISSIONS: 4, INSURANCE: 5, LEGAL: 6 };
  const rest = { MANAGEMENT: 7, REPAIRS: 8, SUPPLIES: 9, TAXES: 10, UTILITIES: 11, HOA: 12 };
  const costs = Object.fromEntries(
    Object.entries({ ...year, ...rest, OTHER: 13, IMPROVEMENTS: 330 }).map(([kind, dollars]) => [
      kind,
      dollars * 100,
    ]),
  );

  it('are those of the form, in its order', () => {
    const sheet = sheetOf(
      book({
        rent: { 2025: 1_000_000, 2026: 5 },
        costs: { 2025: costs, 2026: { REPAIRS: 99_900 } },
        other: { 2025: [{ name: 'Pest control', cents: 1_300 }] },
        improvements: { '2024-12': 33_000_000 },
        loans: [loan({ interest: { 2025: 77_700 } })],
      }),
      '2025',
      TODAY,
    );
    expect(sheet.received.cents).toBe(1_000_000);
    expect(sheet.lines.map(({ line, name, cents }) => `${line} ${name} ${cents / 100}`)).toEqual([
      '5 Advertising 1',
      '6 Auto and travel 2',
      '7 Cleaning and maintenance 3',
      '8 Commissions 4',
      '9 Insurance 5',
      '10 Legal and professional fees 6',
      '11 Management fees 7',
      '12 Mortgage interest 777',
      '14 Repairs 8',
      '15 Supplies 9',
      '16 Taxes 10',
      '17 Utilities 11',
      // Twelve months each of the building and of what was done to it.
      '18 Depreciation 24000',
      '19 Other 25',
    ]);
    const parts = sheet.lines.slice(-2).map(({ parts }) => parts);
    expect(parts).toEqual([
      [
        { name: 'Building', cents: 1_200_000 },
        { name: 'Improvements', cents: 1_200_000 },
      ],
      [
        { name: 'Pest control', cents: 1_300 },
        { name: 'HOA fees', cents: 1_200 },
      ],
    ]);
    // The improvement itself is no cost of this year.
    const spent = 77_700 + 7_800 + 1_300 + 2_400_000;
    expect(sheet.total).toEqual({ cents: spent, estimated: false, missing: false });
    expect(sheet.income).toEqual({ cents: 1_000_000 - spent, estimated: false, missing: false });
  });

  it('have a place for every kind of cost', () => {
    expect(EXPENSE_CATEGORIES.map((category) => lineOf(category)).sort((a, b) => a - b)).toEqual([
      5, 6, 7, 8, 9, 10, 11, 14, 15, 16, 17, 18, 19, 19,
    ]);
  });

  it('are whole dollars that add up', () => {
    const sheet = sheetOf(
      book({
        rent: { 2026: 185_049 },
        costs: { 2026: { REPAIRS: 10_050, SUPPLIES: 10_050, TAXES: 49 } },
        buildingCents: 0,
      }),
      '2026',
      TODAY,
    );
    expect(sheet.received.cents).toBe(185_000);
    expect(amounts(sheet)).toEqual([
      [14, 10_100],
      [15, 10_100],
      // It can be entered, so it is always there.
      [18, 0],
    ]);
    expect(sheet.income.cents).toBe(185_000 - 20_200);
  });

  it('count whatever came in on the line of the rent, and say what it was', () => {
    const received = (over: Parameters<typeof book>[0]) =>
      sheetOf(book({ buildingCents: 0, ...over }), '2026', TODAY).received;
    const other = [
      { name: 'Laundry', cents: 24_020 },
      { name: 'Parking', cents: 144_040 },
      // Two kinds can be called the same.
      { name: 'Laundry', cents: 10_030 },
      { name: 'Coins', cents: 49 },
    ];
    expect(received({ rent: { 2026: 185_049 }, otherIncome: { 2026: other } })).toEqual({
      line: 3,
      name: 'Rents received',
      // Each is whole dollars, and the largest comes first.
      parts: [
        { name: 'Rent', cents: 185_000 },
        { name: 'Parking', cents: 144_000 },
        { name: 'Laundry', cents: 34_100 },
      ],
      cents: 363_100,
      estimated: false,
      missing: false,
    });
    // Another year has nothing of it.
    expect(received({ otherIncome: { 2025: other } })).toMatchObject({ cents: 0, parts: [] });
    const alone = sheetOf(book({ buildingCents: 0, otherIncome: { 2026: other } }), '2026', TODAY);
    expect(alone.income.cents).toBe(178_100);
  });

  it('can be a loss', () => {
    const sheet = sheetOf(book({ rent: { 2026: 100_000 } }), '2026', TODAY);
    expect(sheet.income.cents).toBe(100_000 - 1_200_000);
  });
});

describe('the interest on a loan', () => {
  type Home = Parameters<typeof interestOf>[0];
  const always: Home = { rentedSince: null, archivedOn: null };
  const of = (year: string, over = {}, home = always) => interestOf(home, loan(over), year, TODAY);

  it('is what the lender reports, or else is worked out', () => {
    expect(of('2024', { interest: { 2024: 1_090_000 } })).toEqual({
      cents: 1_090_000,
      estimated: false,
      missing: false,
    });
    // Nothing at all is an answer too.
    expect(of('2024', { interest: { 2024: 0 } })).toEqual({
      cents: 0,
      estimated: false,
      missing: false,
    });
    // Eleven payments, of which the first has a month's interest on all of it.
    const { cents, estimated, missing } = of('2024')!;
    expect([estimated, missing]).toEqual([true, false]);
    expect(cents).toBeGreaterThan(11 * 98_900);
    expect(cents).toBeLessThan(11 * 100_000);
    expect(of('2023')).toBeNull();
    expect(of('2025', { lastPaymentOn: '2024-12-01' })).toBeNull();
    // One that was told counts, also where nothing seems to be due.
    expect(of('2025', { lastPaymentOn: '2024-12-01', interest: { 2025: 5 } })?.cents).toBe(5);
  });

  it('is missing as long as nobody knows the loan', () => {
    const missing = { cents: 0, estimated: false, missing: true };
    expect(of('2026', { amountCents: null })).toEqual(missing);
    expect(of('2026', { firstPaymentOn: null })).toEqual(missing);
    expect(of('2026', { rate: 0 })).toEqual({ ...missing, missing: false });
  });

  it('counts from the day the home was up for rent, until today or until it was given up', () => {
    const payments = (home: Partial<Home>, today = TODAY) => {
      const flat = loan({ monthlyCents: 100_000 });
      const amount = interestOf({ ...always, ...home }, flat, '2026', today);
      return (amount?.cents ?? 0) / 100_000;
    };
    expect(payments({})).toBe(12);
    expect(payments({}, '2026-03-01')).toBe(3);
    expect(payments({}, '2026-02-28')).toBe(2);
    expect(payments({ rentedSince: '2026-09-02' })).toBe(3);
    expect(payments({ rentedSince: '2020-09-02' })).toBe(12);
    expect(payments({ archivedOn: '2026-05-01' })).toBe(5);
    expect(payments({ archivedOn: '2025-12-31' })).toBe(0);
    expect(payments({ rentedSince: '2027-01-01' })).toBe(0);
  });
});

describe('the depreciation', () => {
  const of = (year: string, over = {}, today = TODAY) => depreciationOf(book(over), year, today);
  /** In percent of the building, with the places of the table. */
  const share = (year: string, over = {}, today = TODAY) =>
    (((of(year, over, today).building ?? NaN) / 33_000_000) * 100).toFixed(3);

  it('has the first year of the table for 27½ years, by month', () => {
    const months = Array.from({ length: 12 }, (_, index) => String(index + 1).padStart(2, '0'));
    expect(months.map((month) => share('2024', { rentedSince: `2024-${month}-28` }))).toEqual(
      '3.485 3.182 2.879 2.576 2.273 1.970 1.667 1.364 1.061 0.758 0.455 0.152'.split(' '),
    );
  });

  it('is the same every year after that, until all of it is written off', () => {
    const since = { rentedSince: '1998-04-02' };
    expect(share('1999', since, '2050-01-01')).toBe('3.636');
    const years = Array.from({ length: 40 }, (_, index) => String(1997 + index));
    const all = years.map((year) => of(year, since, '2050-01-01').building!);
    expect(all[0]).toBe(0);
    expect(all.reduce((sum, cents) => sum + cents, 0)).toBe(33_000_000);
    // 8½ months of 1998, 26 whole years, and 9½ months of 2025.
    expect([all[1], all[28], all[29]]).toEqual([850_000, 950_000, 0]);
  });

  it('is counted until now in a year that isn’t over', () => {
    expect(of('2026', {}, '2026-03-01').building).toBe(300_000);
    expect(of('2026', { rentedSince: '2026-03-20' }, '2026-03-21').building).toBe(50_000);
    expect(of('2026', { rentedSince: '2026-04-01' }, '2026-03-21').building).toBe(0);
  });

  it('ends in the middle of the month in which the home was given up', () => {
    expect(of('2025', { archivedOn: '2025-06-30' }).building).toBe(550_000);
    expect(of('2026', { archivedOn: '2025-06-30' }).building).toBe(0);
    expect(of('2024', { archivedOn: '2025-06-30' }).building).toBe(1_200_000);
  });

  it('takes improvements from their own month, but not before the home was up for rent', () => {
    const improvements = { '2019-05': 3_300_000, '2025-07': 330_000 };
    expect(of('2020', { improvements }).improvements).toBe(115_000);
    expect(of('2025', { improvements }).improvements).toBe(120_000 + 5_500);
    // Without that day, from their own.
    expect(of('2019', { improvements, rentedSince: null }).improvements).toBe(75_000);
  });

  it('is not known without the building or the day', () => {
    for (const over of [{ buildingCents: null }, { rentedSince: null }]) {
      expect(of('2026', over).building).toBeNull();
      const sheet = sheetOf(book({ ...over, rent: { 2026: 100_000 } }), '2026', TODAY);
      expect(sheet.lines).toEqual([
        { line: 18, name: 'Depreciation', parts: [], cents: 0, estimated: false, missing: true },
      ]);
      expect(sheet.income).toEqual({ cents: 100_000, estimated: false, missing: true });
    }
  });
});

it('adds properties up, line by line and name by name', () => {
  const maple = sheetOf(
    book({
      rent: { 2026: 200_000 },
      otherIncome: { 2026: [{ name: 'Laundry', cents: 2_000 }] },
      costs: { 2026: { HOA: 12_000, REPAIRS: 5_000, OTHER: 700 } },
      other: { 2026: [{ name: 'Pest control', cents: 700 }] },
    }),
    '2026',
    TODAY,
  );
  const elm = sheetOf(
    book({
      rent: { 2026: 100_000 },
      otherIncome: {
        2026: [
          { name: 'Parking', cents: 4_000 },
          { name: 'Laundry', cents: 3_000 },
        ],
      },
      costs: { 2026: { HOA: 3_000, ADVERTISING: 900, OTHER: 1_000 } },
      other: {
        2026: [
          { name: 'Pest control', cents: 300 },
          { name: 'Gifts', cents: 700 },
        ],
      },
      loans: [loan({ rate: null }), loan({ interest: { 2026: 40_000 } })],
      buildingCents: null,
    }),
    '2026',
    TODAY,
  );
  const both = addUp([maple, elm]);
  expect(both.received).toMatchObject({ line: 3, cents: 309_000 });
  expect(both.received.parts).toEqual([
    { name: 'Rent', cents: 300_000 },
    { name: 'Laundry', cents: 5_000 },
    { name: 'Parking', cents: 4_000 },
  ]);
  expect(amounts(both)).toEqual([
    [5, 900],
    [12, 40_000],
    [14, 5_000],
    [18, 1_200_000],
    [19, 16_700],
  ]);
  expect(both.lines.at(-1)!.parts).toEqual([
    { name: 'HOA fees', cents: 15_000 },
    { name: 'Pest control', cents: 1_000 },
    { name: 'Gifts', cents: 700 },
  ]);
  expect(both.lines.map(({ missing }) => missing)).toEqual([false, true, false, true, false]);
  expect(both.income.cents).toBe(maple.income.cents + elm.income.cents);
  // The sheets themselves stay as they were.
  expect(maple.lines.at(-1)!.cents).toBe(12_700);
  expect(addUp([])).toMatchObject({ received: { cents: 0 }, lines: [], income: { cents: 0 } });
});

describe('the properties and the years there are', () => {
  const books = [
    book({ id: 'rented', rent: { 2026: 100 } }),
    book({ id: 'empty', buildingCents: null }),
    book({ id: 'sold', archivedOn: '2025-03-04', costs: { 2025: { TAXES: 100 } } }),
    book({
      ...{ id: 'lot', archivedOn: '2024-06-30', buildingCents: null },
      otherIncome: { 2024: [{ name: 'Parking', cents: 100 }] },
    }),
    book({ id: 'owing', buildingCents: null, loans: [loan({ rate: null })] }),
  ];
  const shown = (year: string) =>
    sheetsOf({ today: TODAY, first: '2023', books }, year).map(({ book }) => book.id);

  it('are those that are rented out now, and any that had something that year', () => {
    expect(shown('2026')).toEqual(['rented', 'empty', 'owing']);
    // The building was written off, a loan was paid.
    expect(shown('2025')).toEqual(['rented', 'sold', 'owing']);
    // All that came in there was for parking.
    expect(shown('2024')).toEqual(['rented', 'sold', 'lot', 'owing']);
    expect(shown('2023')).toEqual(['rented', 'sold']);
  });

  it('begin with the return that is due', () => {
    const known = { today: '2026-04-30', first: '2023' };
    expect(yearFrom('', known)).toBe('2025');
    expect(yearFrom('', { ...known, today: '2026-05-01' })).toBe('2026');
    expect(yearFrom('', { ...known, first: '2026' })).toBe('2026');
    for (const asked of ['2027', '2022', '26', '2024-01', 'last'])
      expect(yearFrom(asked, known)).toBe('2025');
    expect(yearFrom('2023', known)).toBe('2023');
    expect([yearBeside('2023', -1, known), yearBeside('2023', 1, known)]).toEqual([null, '2024']);
    expect([yearBeside('2026', -1, known), yearBeside('2026', 1, known)]).toEqual(['2025', null]);
  });
});
