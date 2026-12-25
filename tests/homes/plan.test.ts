import { describe, expect, it } from 'vitest';
import { floorFromNumber, floorPlan, homeName, homeNames, tileNumbers } from '@/lib/homes/plan';

const plan = (numbers: string[], floors: Record<string, number> = {}) => {
  const { columns, homes } = floorPlan(numbers.map((no) => ({ no, floor: floors[no] ?? null })));
  const rows: string[][] = [];
  for (const { no, row, column } of homes) (rows[row - 1] ??= [])[column - 1] = no;
  return { columns, rows };
};

it('leaves off what every home of a building shares', () => {
  expect(tileNumbers(['Townhome 1', 'Townhome 2'])).toEqual(['1', '2']);
  expect(tileNumbers(['Unit 1', 'Loft 2'])).toEqual(['Unit 1', 'Loft 2']);
  expect(tileNumbers([' 4B ', '5'])).toEqual(['4B', '5']);
  expect(tileNumbers([])).toEqual([]);
  // Of one home alone nobody can tell what they share.
  expect(tileNumbers(['Townhome 6'])).toEqual(['6']);
  expect(tileNumbers(['Garage apartment'])).toEqual(['Garage apartment']);
});

it('calls a home by its building and number, and a house by its own name', () => {
  const unit = (id: string, propertyId: string, number: string, isImplicit = false) => ({
    ...{ id, propertyId, number, isImplicit },
    property: {
      name: { row: 'Cedar Row', loft: 'Harbor Lofts', oak: 'Oak Bend House' }[propertyId]!,
    },
  });
  const names = homeNames([
    unit('a', 'row', 'Townhome 6'),
    unit('b', 'loft', 'Loft 2'),
    unit('c', 'row', 'Townhome 7'),
    unit('d', 'loft', 'Unit 9'),
    unit('e', 'oak', 'Main', true),
  ]);
  expect([...names.values()].map(({ name }) => name).sort()).toEqual([
    'Cedar Row 6',
    'Cedar Row 7',
    'Harbor Lofts Loft 2',
    'Harbor Lofts Unit 9',
    'Oak Bend House',
  ]);
  expect(names.get('a')).toEqual({ no: '6', name: 'Cedar Row 6' });
  expect(names.get('e')!.no).toBe('');
  // By itself, as its tenant reads it.
  expect(homeName(unit('a', 'row', 'Townhome 6'))).toBe('Cedar Row 6');
  expect(homeName(unit('e', 'oak', 'Main', true))).toBe('Oak Bend House');
});

it('reads the floor from a number that has one', () => {
  expect(['3A', '12b', '304', '1204'].map(floorFromNumber)).toEqual([3, 12, 3, 12]);
  expect(['7', '24', 'Garden', '3AB', '3-A'].map(floorFromNumber)).toEqual(Array(5).fill(null));
});

describe('the plan of a building', () => {
  it('has the top floor first and the homes of a floor side by side', () => {
    expect(plan(['1A', '2B', '1B', '2A', '3A'])).toEqual({
      columns: 2,
      rows: [['3A'], ['2A', '2B'], ['1A', '1B']],
    });
  });

  it('breaks a long floor into rows, counted from the ground', () => {
    expect(plan(['1', '2', '3', '4', '5', '6', '7', '8'])).toEqual({
      columns: 4,
      rows: [
        ['5', '6', '7', '8'],
        ['1', '2', '3', '4'],
      ],
    });
    expect(plan(['1', '2', '3', '4', '5', '6', '7'])).toEqual({
      columns: 4,
      rows: [
        ['5', '6', '7'],
        ['1', '2', '3', '4'],
      ],
    });
  });

  it('follows the floors somebody entered, and guesses none for a few', () => {
    expect(plan(['A', 'B', 'C'], { A: 1, B: 2, C: 2 }).rows).toEqual([['B', 'C'], ['A']]);
    // One home says nothing about its floor: then no number is taken for one.
    expect(plan(['1A', '2A', 'Garden']).rows).toEqual([['1A', '2A', 'Garden']]);
  });

  it('is one place for a house, and none without homes', () => {
    expect(plan([''])).toEqual({ columns: 1, rows: [['']] });
    expect(floorPlan([])).toEqual({ columns: 1, homes: [] });
  });
});
