import { describe, expect, it } from 'vitest';
import {
  adText,
  depositNote,
  freeText,
  kindOf,
  MAX_PHOTOS,
  MAX_TEXT,
  parseListing,
  photoSources,
  sizeOf,
  slugOf,
  termsOf,
} from '@/lib/listings/core';
import { offeredHome, TODAY } from './sample';

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) data.set(name, value);
  return data;
};
const problems = (fields: Record<string, string>) => {
  const parsed = parseListing(form({ rent: '1850', ...fields }));
  return parsed.ok ? {} : parsed.problems;
};

describe('what somebody typed about a home', () => {
  it('needs only the rent', () => {
    expect(parseListing(form({ rent: '$1,850' }))).toEqual({
      ok: true,
      data: {
        rentCents: 185_000,
        depositCents: null,
        moveInFeeCents: null,
        freeOn: null,
        pets: null,
        text: null,
        phone: null,
        showsAddress: false,
        photos: [],
      },
    });
  });

  it('takes the rest of it', () => {
    const given = {
      rent: '1850.50',
      deposit: '0',
      moveInFee: '150',
      freeOn: '2027-01-01',
      pets: 'BOTH',
      text: '  Two rooms.\r\nOne kitchen. ',
      phone: '(512) 555-0100',
      showsAddress: 'on',
      photos: 'b,a,b,',
    };
    expect(parseListing(form(given))).toEqual({
      ok: true,
      data: {
        rentCents: 185_050,
        // No deposit is something to say, no fee isn't.
        depositCents: 0,
        moveInFeeCents: 15_000,
        freeOn: new Date('2027-01-01'),
        pets: 'BOTH',
        text: 'Two rooms.\nOne kitchen.',
        phone: '(512) 555-0100',
        showsAddress: true,
        photos: ['b', 'a'],
      },
    });
    const free = parseListing(form({ ...given, moveInFee: '0' }));
    expect(free.ok && free.data.moveInFeeCents).toBeNull();
  });

  it('says what is wrong, by field', () => {
    expect(problems({ rent: '' })).toEqual({ rent: 'Enter the rent.' });
    expect(problems({ rent: '0' })).toEqual({ rent: 'Enter the rent.' });
    expect(problems({ rent: 'a lot', deposit: '-5', moveInFee: '1.234' })).toEqual({
      rent: 'Enter an amount, for example 1850.',
      deposit: 'Enter an amount, for example 1850.',
      moveInFee: 'Enter an amount, for example 1850.',
    });
    expect(problems({ freeOn: '2027-02-30' })).toEqual({ freeOn: 'Choose a day.' });
    expect(problems({ phone: '12' })).toEqual({ phone: 'Enter a valid phone number.' });
    expect(problems({ text: 'x'.repeat(MAX_TEXT) })).toEqual({});
    expect(problems({ text: 'x'.repeat(MAX_TEXT + 1) })).toEqual({
      text: 'Use 3000 characters or fewer.',
    });
    const photos = (count: number) => Array.from({ length: count }, (_, index) => index).join(',');
    expect(problems({ photos: photos(MAX_PHOTOS) })).toEqual({});
    expect(problems({ photos: photos(MAX_PHOTOS + 1) })).toEqual({
      photos: 'Choose up to 20 photos.',
    });
    // Nothing but the four answers it knows.
    const pets = parseListing(form({ rent: '1', pets: 'toString' }));
    expect(pets.ok && pets.data.pets).toBeNull();
  });
});

describe('the limit of a deposit', () => {
  const cap = { state: 'California', months: 1, note: 'two for small landlords' };

  it('is said when it is passed', () => {
    expect(depositNote(cap, 185_000, 185_000)).toBe('');
    expect(depositNote(cap, 185_000, 185_001)).toBe(
      'California limit: $1,850 (two for small landlords)',
    );
    expect(depositNote({ state: 'Kansas', months: 1.5 }, 100_100, 150_151)).toBe(
      'Kansas limit: $1,501.50',
    );
  });

  it('is not made up', () => {
    expect(depositNote(null, 185_000, 999_999)).toBe('');
    // Without a rent there is nothing to count from, and some limits end at a rent.
    expect(depositNote(cap, 0, 999_999)).toBe('');
    const upTo = { state: 'Tennessee', months: 1, rentUpTo: 1850 };
    expect(depositNote(upTo, 185_000, 200_000)).toBe('Tennessee limit: $1,850');
    expect(depositNote(upTo, 185_001, 200_000)).toBe('');
  });
});

describe('what a home is', () => {
  it('says its size as far as it is known', () => {
    const size = (bedrooms: number | null, bathrooms: number | null, squareFeet: number | null) =>
      sizeOf({ bedrooms, bathrooms, squareFeet });
    expect(size(2, 1, 1200)).toBe('2 beds · 1 bath · 1,200 sq ft');
    expect(size(1, 1.5, null)).toBe('1 bed · 1.5 baths');
    expect(size(0, null, 480)).toBe('Studio · 480 sq ft');
    expect(size(null, null, null)).toBe('');
  });

  it('has a name that doesn’t say where it is', () => {
    const kind = (bedrooms: number | null, number = '3A', inBuilding = true) =>
      kindOf({ bedrooms, number, inBuilding, city: 'Austin' });
    expect(kind(2)).toBe('2-bed apartment in Austin');
    expect(kind(3, 'Whole property', false)).toBe('3-bed home in Austin');
    expect(kind(3, 'Townhome 6')).toBe('3-bed townhome in Austin');
    expect(kind(null, 'Loft B')).toBe('Loft in Austin');
    expect(kind(0)).toBe('Studio in Austin');
    expect(kind(null)).toBe('Apartment in Austin');
    // "Lofty" is only somebody's name for it.
    expect(kind(1, 'Lofty')).toBe('1-bed apartment in Austin');
  });

  it('is free from a day on', () => {
    expect(freeText(null, TODAY)).toBe('Now');
    expect(freeText('2026-12-24', TODAY)).toBe('Now');
    expect(freeText('2026-12-25', TODAY)).toBe('Dec 25');
    expect(freeText('2027-02-01', TODAY)).toBe('Feb 1, 2027');
  });

  it('comes with terms, only those somebody gave', () => {
    const said = (over: Parameters<typeof offeredHome>[0]) =>
      termsOf(offeredHome(over), TODAY).map(({ label, value }) => `${label}: ${value}`);
    expect(said({ moveInFeeCents: 15_050, freeOn: '2026-12-31', pets: 'BOTH' })).toEqual([
      'Available: Dec 31',
      'Deposit: $1,850',
      'Move-in fee: $150.50',
      'Pets: Cats and dogs',
    ]);
    expect(said({ depositCents: 0, pets: 'NONE' })).toEqual([
      'Available: Now',
      'Deposit: None',
      'Pets: None',
    ]);
    expect(said({ depositCents: null, pets: null })).toEqual(['Available: Now']);
  });
});

describe('an ad to copy', () => {
  const url = 'https://rentals.example/rent/maple/home';

  it('says all there is and where to apply', () => {
    expect(adText(offeredHome(), url, TODAY)).toBe(
      [
        '2-bed apartment in Austin · $1,850 a month',
        '',
        '1 Maple St, Unit 3A, Austin, TX 78701',
        '2 beds · 1 bath · 900 sq ft',
        'Available: Now',
        'Deposit: $1,850',
        'Pets: Cats',
        'Dishwasher, Shared laundry',
        '',
        'Bright rooms on a quiet street.',
        '',
        `Photos and application: ${url}`,
        'Phone: (512) 555-0100',
      ].join('\n'),
    );
  });

  it('leaves no gaps, and no address that isn’t to be shown', () => {
    const bare = offeredHome({
      ...{ title: '2-bed apartment in Austin', place: null, size: '', text: null, phone: null },
      ...{ features: [], depositCents: null, pets: null },
    });
    expect(adText(bare, url, TODAY)).toBe(
      `2-bed apartment in Austin · $1,850 a month\n\nAvailable: Now\n\nPhotos and application: ${url}`,
    );
  });
});

describe('addresses', () => {
  it('are made of plain words', () => {
    expect(slugOf('Rocket Homes, LLC')).toBe('rocket-homes-llc');
    expect(slugOf('José & Zoë’s Höfe')).toBe('jose-zoes-hofe');
    expect(slugOf('  --  ')).toBe('');
    expect(slugOf('梅花')).toBe('');
    const long = slugOf('Whitfield Hollingsworth Residential Property Management');
    expect(long).toBe('whitfield-hollingsworth-residential-prop');
    expect(slugOf(`${'a'.repeat(39)} b`)).toBe('a'.repeat(39));
  });

  it('lead to the size that is needed of a photo', () => {
    const sources = (width: number, height: number) =>
      photoSources('maple', 'home', { id: 'p', width, height }).srcSet;
    const path = '/rent/maple/home/photos/p';
    expect(photoSources('maple', 'home', { id: 'p', width: 1600, height: 1000 })).toEqual({
      src: `${path}-large.jpg`,
      srcSet: `${path}-small.jpg 640w, ${path}-large.jpg 1600w`,
      width: 1600,
      height: 1000,
    });
    // An upright one is 640 high, and a small one isn't made larger.
    expect(sources(900, 1200)).toBe(`${path}-small.jpg 480w, ${path}-large.jpg 900w`);
    expect(sources(600, 400)).toBe(`${path}-small.jpg 600w, ${path}-large.jpg 600w`);
  });
});
