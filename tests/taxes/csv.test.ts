import { describe, expect, it } from 'vitest';
import type { Taxes } from '@/lib/taxes/core';
import { costsCsv, incomeCsv, summaryCsv } from '@/lib/taxes/csv';
import { book, loan, TODAY } from './sample';

const taxes: Taxes = {
  today: TODAY,
  first: '2024',
  books: [
    book({
      rent: { 2025: 2_400_000, 2026: 2_500_000 },
      costs: { 2025: { REPAIRS: 120_000, HOA: 36_000, OTHER: 9_000 } },
      other: { 2025: [{ name: 'Rental permit', cents: 9_000 }] },
      loans: [loan()],
    }),
    book({
      id: 'elm',
      name: '=Elm, "the old one"',
      address: '18 Elm St, Austin, TX 78704',
      rent: { 2025: 1_800_000 },
      costs: { 2025: { REPAIRS: 40_000 } },
      loans: [loan({ rate: null })],
      buildingCents: null,
    }),
  ],
};
const lines = (text: string) => text.slice(1).split('\r\n');

describe('the summary for whoever prepares the return', () => {
  it('has a column for each property and a row for each line', () => {
    const text = summaryCsv(taxes, '2025');
    expect(text[0]).toBe('\ufeff');
    const interest = 11_795;
    expect(lines(text)).toEqual([
      'Line,Schedule E 2025,Maple Court,"\'=Elm, ""the old one""",All homes,Note',
      '1a,Address,"128 Maple Ave, Austin, TX 78704","18 Elm St, Austin, TX 78704",,',
      '3,Rents received,24000,18000,42000,',
      `12,Mortgage interest,${interest},,${interest},"Estimated: Maple Court. Not entered: =Elm, ""the old one"""`,
      '14,Repairs,1200,400,1600,',
      '18,Depreciation,12000,,12000,"Not entered: =Elm, ""the old one"""',
      '19,Other,450,0,450,',
      ',HOA fees,360,0,360,',
      ',Rental permit,90,0,90,',
      `20,Total expenses,${1_200 + 450 + 12_000 + interest},400,${1_600 + 450 + 12_000 + interest},`,
      `21,Income or loss,${24_000 - 13_650 - interest},17600,${42_000 - 14_050 - interest},`,
      '',
    ]);
  });

  it('says what the rents received consist of where that is more than the rent', () => {
    const [maple, elm] = taxes.books;
    const parking = { 2025: [{ name: 'Parking', cents: 144_000 }] };
    const books = [{ ...maple, otherIncome: parking }, elm];
    expect(lines(summaryCsv({ ...taxes, books }, '2025')).slice(2, 6)).toEqual([
      '3,Rents received,25440,18000,43440,',
      ',Rent,24000,18000,42000,',
      ',Parking,1440,0,1440,',
      expect.stringMatching(/^12,/),
    ]);
  });

  it('says how far it goes in a year that isn’t over, and what is not with it', () => {
    const [head, ...rest] = lines(summaryCsv(taxes, '2026', ['2 receipts are missing']));
    expect(head.split(',').slice(0, 3)).toEqual(['Line', '"Schedule E 2026', ' until 2026-12-26"']);
    expect(rest.at(-2)).toBe(',2 receipts are missing');
    // Only the one that names itself is there every time.
    expect(rest.find((row) => row.startsWith('21,'))).toMatch(/^21,Income or loss,\d+,0,\d+,$/);
  });
});

it('lists what came in besides the rent, and takes nothing for a formula', () => {
  const income = { day: '2025-03-08', property: 'Maple Court', home: null, payer: null };
  expect(
    lines(
      incomeCsv([
        { ...income, category: 'LAUNDRY', cents: 24_050, description: 'Coins, twice' },
        {
          ...{ ...income, category: 'STORAGE', cents: 9_000, description: null },
          ...{ home: '4B', payer: '=Nadia' },
        },
      ]),
    ),
  ).toEqual([
    'Date,Property,Home,Category,Amount,Paid by,Description',
    '2025-03-08,Maple Court,,Laundry,240.50,,"Coins, twice"',
    "2025-03-08,Maple Court,4B,Storage,90.00,'=Nadia,",
    '',
  ]);
});

it('lists each cost with its line, and takes nothing for a formula', () => {
  const at = { property: 'Maple Court', home: null };
  const cost = { day: '2025-03-04', ...at, vendor: null, receipts: [] };
  expect(
    lines(
      costsCsv([
        { ...cost, category: 'REPAIRS', cents: 12_050, description: '@SUM(A1), "fast"' },
        {
          ...{ ...cost, category: 'IMPROVEMENTS', cents: 1_450_000, description: null },
          ...{ home: '4B', vendor: '-Roofs', receipts: ['a.pdf', 'b.jpg'] },
        },
      ]),
    ),
  ).toEqual([
    'Date,Property,Home,Category,Line,Amount,Vendor,Description,Receipt',
    '2025-03-04,Maple Court,,Repairs,14,120.50,,"\'@SUM(A1), ""fast""",',
    "2025-03-04,Maple Court,4B,Improvements,18,14500.00,'-Roofs,,a.pdf; b.jpg",
    '',
  ]);
});
