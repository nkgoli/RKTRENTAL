import { describe, expect, it } from 'vitest';
import {
  findWhere,
  movedText,
  neighbors,
  parseWhere,
  startsAt,
  whereLabel,
  whereValue,
  type RepairBuilding,
} from '@/lib/maintenance/where';

const maple = { id: 'maple', name: 'Maple Court' };
const elm = { id: 'elm', name: '18 Elm Street' };
const unit = (number: string) => ({ number, isImplicit: false });
const house = { number: 'Whole property', isImplicit: true };

const [alex, sam, kim] = ['Alex Rivera', 'Sam Rivera', 'Kim Lee'].map((name) => ({
  id: name.split(' ')[0].toLowerCase(),
  name,
}));
const home = (id: string, tenants = [alex]) => ({ id, name: `Maple Court · Unit ${id}`, tenants });
const buildings: RepairBuilding[] = [
  { ...elm, whole: false, homes: [{ id: 'house', name: elm.name, tenants: [kim] }] },
  { ...maple, whole: true, homes: [home('2a', []), home('4b', [sam, alex]), home('4c', [kim])] },
  { id: 'oak', name: 'Oak Row', whole: true, homes: [] },
];

describe('where a repair is', () => {
  it('is a home, a house or all of a building', () => {
    expect(whereLabel(maple, unit('4B'))).toBe('Maple Court · Unit 4B');
    expect(whereLabel(maple, null)).toBe('Maple Court · Whole building');
    expect(whereLabel(elm, house)).toBe('18 Elm Street');
  });

  it('says how it was moved, with the buildings only where those differ', () => {
    const at = (property: typeof maple, one: typeof house | null) => ({ property, unit: one });
    expect(movedText(at(maple, unit('4B')), at(maple, null))).toBe('Unit 4B → Whole building');
    expect(movedText(at(maple, null), at(maple, unit('2A')))).toBe('Whole building → Unit 2A');
    expect(movedText(at(elm, house), at(maple, null))).toBe(
      '18 Elm Street → Maple Court · Whole building',
    );
  });

  it('comes out of a form as it went in', () => {
    for (const at of [{ unitId: 'u:1' }, { propertyId: 'p' }])
      expect(parseWhere(whereValue({ unitId: null, propertyId: '', ...at }))).toEqual(at);
    for (const nonsense of ['', 'unit', 'unit:', 'room:1', 'a unit:1'])
      expect(parseWhere(nonsense)).toBeNull();
  });

  it('is only what the form offers', () => {
    expect(findWhere(buildings, 'unit:4b')).toEqual({
      ...{ building: buildings[1], home: buildings[1].homes[1] },
    });
    expect(findWhere(buildings, 'property:oak')).toEqual({ building: buildings[2], home: null });
    for (const other of ['unit:maple', 'property:4b', 'unit:gone', ''])
      expect(findWhere(buildings, other)).toBeNull();
  });
});

describe('where a new one starts', () => {
  it.each<[string, Parameters<typeof startsAt>[1], string | null]>([
    ['nowhere until somebody chooses', {}, ''],
    ['in the home it was opened for', { unitId: '4b' }, 'unit:4b'],
    ['in that home of the building', { propertyId: 'maple', unitId: '4b' }, 'unit:4b'],
    ['with a building of many homes, nowhere yet', { propertyId: 'maple' }, ''],
    ['with all of a building', { propertyId: 'maple', whole: true }, 'property:maple'],
    ['in the one home of a house', { propertyId: 'elm' }, 'unit:house'],
    ['in a house, which is no building', { propertyId: 'elm', whole: true }, 'unit:house'],
    ['at a building without a home', { propertyId: 'oak', whole: true }, 'property:oak'],
    ['nowhere for a home that isn’t offered', { unitId: 'gone' }, null],
    ['nowhere for a home of another building', { propertyId: 'elm', unitId: '4b' }, null],
    ['nowhere for a building that isn’t offered', { propertyId: 'gone' }, null],
  ])('%s', (_, at, value) => {
    expect(startsAt(buildings, at)).toBe(value);
  });

  it('is the only home there is', () => {
    expect(startsAt([buildings[0]], {})).toBe('unit:house');
    expect(startsAt([buildings[1]], {})).toBe('');
    expect(startsAt([], {})).toBe('');
  });
});

it('can be told of by whoever lives there, and by everybody else in the building', () => {
  const told = (value: string) => neighbors(findWhere(buildings, value));
  expect(told('unit:4b')).toEqual({ here: [sam, alex], others: [kim] });
  // Somebody with two homes there is named once, where the repair is.
  const both = [{ ...buildings[1], homes: [home('4b', [alex]), home('4c', [kim, alex])] }];
  expect(neighbors(findWhere(both, 'unit:4b'))).toEqual({ here: [alex], others: [kim] });
  expect(told('property:maple')).toEqual({ here: [], others: [alex, kim, sam] });
  expect(told('unit:house')).toEqual({ here: [kim], others: [] });
  expect(told('')).toEqual({ here: [], others: [] });
});
