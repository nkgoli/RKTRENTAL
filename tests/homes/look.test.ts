import { describe, expect, it } from 'vitest';
import {
  allHomes,
  allPlaces,
  autopayStatus,
  countsOf,
  dollars,
  endsLaterBy,
  endsSoonBy,
  faceOf,
  finds,
  firstRepair,
  isHome,
  kindsOf,
  lastDayOf,
  lookFrom,
  lookIn,
  looksOf,
  nameOf,
  repairStatus,
  rowUnder,
  shortDay,
  statusOf,
  sumOf,
  usd,
} from '@/lib/homes/look';
import type { Autopay, Home, Site } from '@/lib/homes/types';
import { building, home, homesOf, repair, site, TODAY, until, vacant } from './sample';

const face = (one: Home | Site, look: 'rent' | 'leases' | 'repairs') => {
  const { mark, value, icon, who } = faceOf(one, look, TODAY);
  return [mark, value, icon, who];
};

describe('what somebody looks at the homes for', () => {
  const helper = (...areas: string[]) => ({ role: 'HELPER', areas });

  it('is what they work on, and an address names only what they don’t see at first', () => {
    const manager = { role: 'MANAGER' };
    expect(looksOf(manager)).toEqual(['rent', 'leases', 'repairs']);
    expect(looksOf(helper('REPAIRS', 'LEASING'))).toEqual(['leases', 'repairs']);
    expect(looksOf(helper('REPAIRS'))).toEqual(['repairs']);
    expect([lookIn(manager, 'rent'), lookIn(manager, 'leases')]).toEqual(['', 'leases']);
    expect(lookIn(helper('LEASING', 'REPAIRS'), 'leases')).toBe('');
  });

  it('is what they see at first when an address asks for something else', () => {
    expect(lookFrom({ role: 'MANAGER' }, 'repairs')).toBe('repairs');
    expect(lookFrom({ role: 'MANAGER' }, '')).toBe('rent');
    expect(lookFrom(helper('REPAIRS', 'LEASING'), 'rent')).toBe('leases');
    expect(lookFrom(helper('REPAIRS', 'LEASING'), 'repairs')).toBe('repairs');
    expect(lookFrom(helper('MONEY'), 'constructor')).toBe('rent');
  });
});

describe('amounts and days', () => {
  it('leaves out cents that say nothing', () => {
    expect([usd(185_000), usd(96_375), usd(0)]).toEqual(['$1,850', '$963.75', '$0']);
    // On a tile there is no room for them, but a last few cents are no nothing.
    expect([dollars(96_375), dollars(103_550), dollars(40)]).toEqual(['$964', '$1,036', '$0.40']);
  });

  it('names the year only where it is another one', () => {
    expect([shortDay('2026-12-31', TODAY), shortDay('2027-01-04', TODAY)]).toEqual([
      'Dec 31',
      'Jan 4, 2027',
    ]);
  });

  it('counts whole months for leases that end', () => {
    expect([endsSoonBy(TODAY), endsLaterBy(TODAY)]).toEqual(['2027-02-28', '2027-05-31']);
    expect([endsSoonBy('2026-01-31'), endsLaterBy('2026-01-31')]).toEqual([
      '2026-03-31',
      '2026-06-30',
    ]);
  });
});

describe('the rent of a home', () => {
  it.each([
    [home('1a'), ['paid', '', 'check', 'Rivera']],
    [home('1a', { state: 'way', openCents: 185_000 }), ['way', '', 'way', 'Rivera']],
    [home('1a', { state: 'late', openCents: 96_375 }), ['late', '$964', null, 'Rivera']],
    // Open, and nobody has to do anything yet.
    [home('1a', { state: 'due', openCents: 5_000 }), ['plain', '$50', null, 'Rivera']],
    [home('1a', { state: 'none' }), ['plain', '', null, 'Rivera']],
    [vacant('1a'), ['vacant', '', null, 'Vacant']],
    [
      vacant('1a', { starts: { id: 'l2', from: '2027-01-04', who: 'Kim' } }),
      ['vacant', '', null, 'From Jan 4'],
    ],
    [
      vacant('1a', { starts: { id: 'l2', from: '2028-01-04', who: 'Kim' } }),
      ['vacant', '', null, 'From Jan 4, 2028'],
    ],
  ])('shows on its tile: %#', (one, shown) => {
    expect(face(one, 'rent')).toEqual(shown);
  });

  it('is said in full in the panel', () => {
    const all = homesOf(building([]));
    const says = (one: Home) => statusOf(one, 'rent', all);
    expect(says(home('1a'))).toBe('December paid');
    expect(says(home('1a', { state: 'late', openCents: 96_375 }))).toBe('$963.75 late');
    expect(says(home('1a', { state: 'way', openCents: 185_000 }))).toBe('$1,850 on its way');
    expect(says(home('1a', { state: 'due', openCents: 5_000 }))).toBe('$50 due');
    expect(says(home('1a', { state: 'none' }))).toBe('Nothing due');
    expect(says(vacant('1a'))).toBe('Vacant');
    expect(says(vacant('1a', { starts: { id: 'l', from: '2026-12-28', who: 'Kim' } }))).toBe(
      'Let from Dec 28',
    );
  });
});

it('says what autopay does next, or that it needs a look', () => {
  const says = (over: Partial<Autopay> = {}) =>
    autopayStatus(
      { person: 'alex', next: { on: '2026-12-29', cents: 185_000 }, trouble: null, ...over },
      TODAY,
    );
  expect(says()).toBe('$1,850 on Dec 29');
  expect(says({ next: { on: '2027-01-01', cents: 92_550 } })).toBe('$925.50 on Jan 1, 2027');
  // It is on, and no more rent is to come.
  expect(says({ next: null })).toBe('On');
  // What didn't work comes before what is next.
  expect(says({ trouble: 'failed' })).toBe('Didn’t go through');
  expect(says({ next: null, trouble: 'paused' })).toBe('Paused');
});

describe('the lease of a home', () => {
  const kind = (lease: Partial<Home>) => kindsOf(home('1a', lease), 'leases', TODAY)[0] ?? null;

  it('needs a decision in this month and the next two, and can wait for three more', () => {
    expect(kind(until('2026-12-20'))).toBe('ends');
    expect(kind(until('2027-02-28'))).toBe('ends');
    expect(kind(until('2027-03-01'))).toBe('soon');
    expect(kind(until('2027-05-31'))).toBe('soon');
    expect(kind(until('2027-06-01'))).toBeNull();
    expect(kind(until(null))).toBe('monthly');
  });

  it('needs none once somebody signed for what follows', () => {
    const next = { id: 'n', from: '2027-01-01', to: '2027-12-31', same: true, who: 'Kim' };
    expect(kind(until('2026-12-31', next))).toBeNull();
    expect(lastDayOf(until('2026-12-31', next))).toBe('2027-12-31');
    // These tenants go all the same when somebody else moves in.
    expect(lastDayOf(until('2026-12-31', { ...next, same: false }))).toBe('2026-12-31');
  });

  it('shows its last month, or that it has none', () => {
    expect(face(home('1a', until('2027-02-28')), 'leases')).toEqual([
      'ends',
      'Feb ’27',
      null,
      'Rivera',
    ]);
    expect(face(home('1a', until(null)), 'leases')).toEqual(['way', 'Monthly', null, 'Rivera']);
    const all = homesOf(building([]));
    expect(statusOf(home('1a', until('2027-02-28')), 'leases', all)).toBe('Ends Feb 28, 2027');
    expect(statusOf(home('1a', until('2026-12-20')), 'leases', all)).toBe('Ended Dec 20');
    expect(statusOf(home('1a', until(null)), 'leases', all)).toBe('Month to month');
  });
});

describe('the repairs of a home', () => {
  const sink = repair('r1');
  const heat = repair('r2', { title: 'No heat', urgent: true });

  it('puts the urgent one on the tile', () => {
    expect(face(home('1a', { repairs: [sink, heat] }), 'repairs')).toEqual([
      'late',
      '',
      'fix',
      'No heat',
    ]);
    expect(face(home('1a', { repairs: [sink] }), 'repairs')).toEqual([
      'fix',
      '',
      'fix',
      'Kitchen sink leak',
    ]);
    expect(face(home('1a'), 'repairs')).toEqual(['plain', '', null, 'Rivera']);
    expect(face(vacant('1a'), 'repairs')).toEqual(['vacant', '', null, 'Vacant']);
  });

  it('says when somebody comes, else who has it, else that it is new', () => {
    const keyline = { status: 'ASSIGNED', vendor: 'Keyline' } as const;
    expect(repairStatus({ ...sink, ...keyline, bookedFor: '2027-01-06' })).toBe('Wed, Jan 6');
    expect(repairStatus({ ...sink, ...keyline })).toBe('Keyline');
    expect(repairStatus({ ...sink, status: 'ASSIGNED' })).toBe('Assigned');
    expect(repairStatus({ ...sink, status: 'IN_PROGRESS' })).toBe('In progress');
    expect([repairStatus(heat), repairStatus(sink)]).toEqual(['Urgent', 'New']);
  });
});

describe('the counts above the homes', () => {
  const homes = homesOf(
    building([
      home('1a'),
      home('1b', { state: 'late', openCents: 96_375, gotCents: 88_625, repairs: [repair('r1')] }),
      home('1c', until('2027-01-31')),
      home('1d', {
        ...until(null),
        repairs: [repair('r2', { urgent: true }), repair('r3'), repair('r4')],
      }),
      vacant('1e'),
    ]),
  );
  const counts = (look: 'rent' | 'leases' | 'repairs') =>
    countsOf(homes, look).map(({ label, count }) => [label, count]);

  it('are about what is looked at', () => {
    expect(counts('rent')).toEqual([
      ['Paid', 3],
      ['On its way', 0],
      ['Late', 1],
      ['Vacant', 1],
    ]);
    expect(counts('leases')).toEqual([
      ['End by February', 1],
      ['End by May', 0],
      ['Monthly', 1],
      ['Vacant', 1],
    ]);
    // Repairs, not homes with repairs.
    expect(counts('repairs')).toEqual([
      ['Urgent', 1],
      ['Open', 3],
    ]);
  });

  it('name rent that is due only while there is some', () => {
    const due = homesOf(building([home('1a', { state: 'due', openCents: 185_000 })]));
    expect(countsOf(due, 'rent').map(({ kind }) => kind)).toEqual([
      'paid',
      'way',
      'due',
      'late',
      'vacant',
    ]);
  });

  it('stand beside the building too', () => {
    const [maple] = homes.buildings;
    expect(sumOf(maple, 'rent', TODAY)).toBe('$6,436 of $7,400');
    expect(sumOf(maple, 'leases', TODAY)).toBe('1 ending by May');
    expect(sumOf(maple, 'repairs', TODAY)).toBe('4 open');
    expect(sumOf(building([vacant('1a')]), 'rent', TODAY)).toBe('');
  });
});

describe('a building on its own', () => {
  const boiler = repair('boiler', { title: 'Boiler leaks', urgent: true });
  const roof = repair('roof', { title: 'Loose tiles', status: 'ASSIGNED', vendor: 'Keyline' });
  const floors = building([home('1a', { repairs: [repair('r1')] }), home('2a')], {
    repairs: [roof, boiler],
  });
  const homes = homesOf(floors);

  it('is told from a home, and says that it is all of it', () => {
    expect([isHome(floors), isHome(floors.homes[0]), isHome(site())]).toEqual([false, true, false]);
    expect([nameOf(floors), nameOf(floors.homes[0])]).toEqual([
      'Maple Court · Whole building',
      'Maple Court 1A',
    ]);
  });

  it('shows what is broken in none of its homes, the urgent one first', () => {
    expect(firstRepair(floors)).toBe(boiler);
    expect(firstRepair(site({ repairs: [roof] }))).toBe(roof);
    expect(firstRepair(site())).toBeUndefined();
    expect(face(floors, 'repairs')).toEqual(['late', '', 'fix', 'Boiler leaks']);
    expect(face(site({ repairs: [roof] }), 'repairs')).toEqual(['fix', '', 'fix', 'Loose tiles']);
    expect(face(site(), 'repairs')).toEqual(['plain', '', null, '']);
    expect([floors, site()].map((one) => statusOf(one, 'repairs', homes))).toEqual([
      '2 open',
      'No repairs',
    ]);
    // Rent and leases are matters of its homes.
    for (const look of ['rent', 'leases'] as const) {
      expect(face(floors, look)).toEqual(['plain', '', null, '']);
      expect(kindsOf(floors, look, TODAY)).toEqual([]);
    }
  });

  it('counts with the repairs of its homes', () => {
    expect(countsOf(homes, 'repairs').map(({ count }) => count)).toEqual([1, 2]);
    expect(sumOf(floors, 'repairs', TODAY)).toBe('3 open');
    expect(kindsOf(floors, 'repairs', TODAY)).toEqual(['urgent', 'open']);
    expect(kindsOf(site({ repairs: [roof] }), 'repairs', TODAY)).toEqual(['open']);
    expect(kindsOf(site(), 'repairs', TODAY)).toEqual([]);
  });

  it('stands before its homes in a list, and under them in the picture', () => {
    const bare = [site({ id: 'oak', name: 'Oak Row' })];
    expect(allPlaces({ ...homes, bare }).map(({ id }) => id)).toEqual(['maple', '1a', '2a', 'oak']);
    expect(rowUnder(floors)).toBe(2);
    const high = { ...floors.homes[0], row: 4 };
    expect(rowUnder({ homes: [high, floors.homes[1]] })).toBe(5);
  });

  it('is found by its name, and as the whole building', () => {
    expect(['maple', 'whole', 'maple building'].map((typed) => finds(floors, typed))).toEqual([
      true,
      true,
      true,
    ]);
    expect(finds(floors, 'rivera')).toBe(false);
  });
});

it('lists homes by their numbers, building by building', () => {
  const floors = building([home('10'), home('9'), home('2a'), home('1')]);
  const house = building([home('elm', { no: '' })], { id: 'elm', name: '18 Elm Street' });
  expect(allHomes(homesOf(floors, house)).map(({ id }) => id)).toEqual([
    '1',
    '2a',
    '9',
    '10',
    'elm',
  ]);
});

it('finds a home by its name and by those who live there', () => {
  expect(finds(home('2a'), 'maple 2A')).toBe(true);
  expect(finds(home('2a'), 'river')).toBe(true);
  expect(finds(home('2a'), 'rivera maple')).toBe(true);
  expect(finds(home('2a'), 'rivera oak')).toBe(false);
});
