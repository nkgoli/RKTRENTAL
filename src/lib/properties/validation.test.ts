import { describe, expect, it } from 'vitest';
import { checkTypeChange, parsePropertyInput, parseUnitInput } from './validation';

const valid = {
  name: ' Oak Terrace ',
  type: 'MULTI_UNIT',
  street: '12 Oak St',
  city: 'Austin',
  state: 'tx',
  postalCode: '78704',
  yearBuilt: '1998',
  ownerId: '',
  unitCount: '3',
};
const now = new Date('2026-10-14T00:00:00Z');

describe('parsePropertyInput', () => {
  it('trims, normalizes state and parses numbers', () => {
    const r = parsePropertyInput(valid, { now });
    expect(r).toEqual({
      ok: true,
      data: {
        name: 'Oak Terrace',
        type: 'MULTI_UNIT',
        street: '12 Oak St',
        city: 'Austin',
        state: 'TX',
        postalCode: '78704',
        yearBuilt: 1998,
        hasSharedLaundry: false,
        isFloodZone: false,
        ownerId: null,
        unitCount: 3,
      },
    });
  });

  it('takes what is ticked, each on its own', () => {
    for (const ticked of ['hasSharedLaundry', 'isFloodZone'])
      expect(parsePropertyInput({ ...valid, [ticked]: 'on' }, { now })).toMatchObject({
        ok: true,
        data: { hasSharedLaundry: false, isFloodZone: false, [ticked]: true },
      });
  });

  it('reads FormData', () => {
    const fd = new FormData();
    for (const [k, v] of Object.entries(valid)) fd.set(k, v);
    expect(parsePropertyInput(fd, { now }).ok).toBe(true);
  });

  it('reports every bad field', () => {
    const r = parsePropertyInput(
      {
        ...valid,
        name: 'x'.repeat(121),
        type: 'HOUSE',
        state: 'Texas',
        postalCode: '7870',
        yearBuilt: '1700',
      },
      { now },
    );
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.errors).sort()).toEqual([
        'name',
        'postalCode',
        'state',
        'type',
        'yearBuilt',
      ]);
    }
  });

  it('takes the street address for a name when there is none', () => {
    const unnamed = parsePropertyInput({ ...valid, name: '  ' }, { now });
    expect(unnamed).toMatchObject({ ok: true, data: { name: '12 Oak St', street: '12 Oak St' } });
    // Without either, only the address is missing.
    const neither = parsePropertyInput({ ...valid, name: '', street: '' }, { now });
    expect(neither).toEqual({ ok: false, errors: { street: 'Street address is required' } });
  });

  it('accepts ZIP+4 and rejects a future year built', () => {
    expect(parsePropertyInput({ ...valid, postalCode: '78704-1234' }, { now }).ok).toBe(true);
    const r = parsePropertyInput({ ...valid, yearBuilt: '2040' }, { now });
    expect(r.ok).toBe(false);
  });

  it('ignores unit count for single-unit homes and bounds it for multi-unit', () => {
    const single = parsePropertyInput({ ...valid, type: 'SINGLE_UNIT', unitCount: '99' }, { now });
    expect(single.ok && single.data.unitCount).toBe(0);
    expect(parsePropertyInput({ ...valid, unitCount: '-1' }, { now }).ok).toBe(false);
    expect(parsePropertyInput({ ...valid, unitCount: '5000' }, { now }).ok).toBe(false);
  });
});

describe('parseUnitInput', () => {
  it('parses a full unit', () => {
    const r = parseUnitInput({
      number: ' 6A ',
      bedrooms: '2',
      bathrooms: '1.5',
      squareFeet: '950',
      listedRent: '$1,750.50',
      status: 'VACANT',
    });
    expect(r).toEqual({
      ok: true,
      data: {
        number: '6A',
        bedrooms: 2,
        bathrooms: 1.5,
        squareFeet: 950,
        listedRent: 1750.5,
        marketRent: null,
        floor: null,
        amenities: [],
        hasBalconyPatio: false,
        status: 'VACANT',
      },
    });
  });

  it('parses floor, market rent and amenities', () => {
    const r = parseUnitInput({
      number: '4B',
      floor: '4',
      marketRent: '$1,900',
      amenities: 'Balcony, In-unit laundry,, Balcony',
    });
    expect(r).toMatchObject({
      ok: true,
      data: { floor: 4, marketRent: 1900, amenities: ['Balcony', 'In-unit laundry'] },
    });
    expect(parseUnitInput({ number: '4B', floor: 'x' }).ok).toBe(false);
  });

  it('treats blanks as null, and what was not asked as well', () => {
    expect(parseUnitInput({ number: '1', bedrooms: ' ' })).toMatchObject({
      ok: true,
      data: { bedrooms: null, listedRent: null, hasBalconyPatio: false, status: null },
    });
    // A house has no number.
    expect(parseUnitInput({ bedrooms: '3', hasBalconyPatio: 'on' })).toMatchObject({
      ok: true,
      data: { number: null, bedrooms: 3, hasBalconyPatio: true },
    });
  });

  it('lets a lease say whether somebody lives there, and an archived one is no answer here', () => {
    expect(parseUnitInput({ number: '1', status: 'TURNOVER' })).toMatchObject({
      data: { status: 'TURNOVER' },
    });
    for (const status of ['OCCUPIED', 'ARCHIVED'])
      expect(parseUnitInput({ number: '1', status })).toEqual({
        ok: false,
        errors: { status: 'Choose a status' },
      });
  });

  it('rejects bad values', () => {
    const r = parseUnitInput({
      number: '',
      bedrooms: '-1',
      bathrooms: '1.25',
      squareFeet: '0',
      listedRent: 'abc',
      status: 'GONE',
    });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(Object.keys(r.errors).sort()).toEqual([
        'bathrooms',
        'bedrooms',
        'listedRent',
        'number',
        'squareFeet',
        'status',
      ]);
    }
  });

  it('keeps one space between the words of a number, and no more than 40 characters', () => {
    expect(parseUnitInput({ number: ' Suite   B ' })).toMatchObject({
      data: { number: 'Suite B' },
    });
    expect(parseUnitInput({ number: 'x'.repeat(41) })).toMatchObject({
      errors: { number: 'Unit number must be 40 characters or fewer' },
    });
  });
});

describe('checkTypeChange', () => {
  it('blocks single-unit when several units exist', () => {
    expect(checkTypeChange('SINGLE_UNIT', 2)).not.toBeNull();
    expect(checkTypeChange('SINGLE_UNIT', 1)).toBeNull();
    expect(checkTypeChange('MULTI_UNIT', 12)).toBeNull();
  });
});
