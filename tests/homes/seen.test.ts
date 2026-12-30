import { describe, expect, it } from 'vitest';
import { AREAS, leads, type Area } from '@/lib/auth/areas';
import { looksOf } from '@/lib/homes/look';
import { homeFor, homesFor } from '@/lib/homes/seen';
import type { Home } from '@/lib/homes/types';
import { tasksOf } from '@/lib/today/tasks';
import { building, condition, deposit, home, homesOf, repair, site, today, vacant } from './sample';

const manager = { role: 'MANAGER' };
const helper = (...areas: Area[]) => ({ role: 'HELPER', areas });
/** Every helper there can be who doesn't do it all. */
const helpers: Area[][] = [
  ['REPAIRS'],
  ['LEASING'],
  ['MONEY'],
  ['REPAIRS', 'LEASING'],
  ['REPAIRS', 'MONEY'],
  ['LEASING', 'MONEY'],
];

const note = { id: 'n1', text: 'Shut-off', by: 'Jo', on: '2026-12-05', edited: false };
/** A home with something of everything, where each value says whose it is. */
const full: Home = home('2a', {
  rentCents: 100_001,
  state: 'late',
  openCents: 700_001,
  lateSince: '2026-07-01',
  owesCents: 700_002,
  reminded: '2026-07-02',
  dueCents: 700_003,
  gotCents: 700_004,
  autopay: [{ person: 't-2a', next: { on: '2026-07-03', cents: 700_005 }, trouble: 'failed' }],
  deposits: [deposit({ cents: 700_006, left: '2026-07-04', due: '2026-07-05' })],
  lease: {
    id: 'l-2a',
    from: '2026-01-01',
    to: '2026-08-01',
    monthly: '2026-08-02',
    leaves: '2027-01-10',
    next: { id: 'l-next', from: '2027-01-15', to: '2026-08-03', same: false, who: 'Next Nora' },
    offer: {
      id: 'offer-8',
      rentCents: 800_001,
      until: '2026-08-04',
      sent: '2026-08-05',
      reminded: '2026-08-06',
      answer: 'agreed',
      answered: '2026-08-07',
    },
  },
  draft: {
    id: 'draft-8',
    from: '2026-08-08',
    who: 'Draft Dee',
    edited: '2026-08-09',
    renews: true,
  },
  applicants: 88,
  applied: '2026-08-10',
  chosen: { who: 'Chosen Cho', on: '2026-08-11' },
  leftOver: { people: [{ id: 'left-8', name: 'Left Lou' }], since: '2026-08-14' },
  listed: '2026-08-12',
  asked: { count: 89, since: '2026-08-13' },
  files: [
    { id: 'file-8', name: 'Lease 8.pdf' },
    { id: 'letter-78', name: 'Letter 78.pdf', letter: true },
  ],
  repairs: [repair('repair-9', { title: 'Leak 9', since: '2026-09-01', vendor: 'Vendor 9' })],
  condition: [condition('MOVE_IN', { TENANT: '2026-12-20' })],
  photos: 4,
  ...{ spentCents: 700_007, otherIncomeCents: 700_008 },
  ...{ notes: [note], noteCount: 5 },
});
/** What stands in a home that belongs to one of the areas alone. */
const OWN: Record<Area, RegExp> = {
  MONEY: /70000\d|2026-07-|"late"|failed/,
  LEASING: /8000\d\d|2026-08-|-8"|Draft|Chosen|Left|:88|:89|Lease 8/,
  REPAIRS: /repair-9|Leak|Vendor|2026-09-/,
};

describe('a home, for whoever runs the company', () => {
  it('is all there is', () => {
    expect(homeFor(manager, full)).toEqual(full);
    expect(homeFor(helper(...AREAS), full)).toEqual(full);
    const homes = homesOf(building([full, vacant('2b')]));
    expect(homesFor(manager, homes)).toEqual(homes);
  });
});

describe('a building on its own, for a helper', () => {
  const its = (id: string) => ({
    ...{ repairs: [repair(id)], spentCents: 5_000, otherIncomeCents: 6_000 },
  });
  const homes = {
    ...homesOf(building([vacant('2b')], its('roof'))),
    bare: [site({ id: 'oak', name: 'Oak Row', ...its('fence') })],
  };
  it.each(helpers)('says what it cost only to whoever keeps the books: %s %s', (...areas) => {
    const { buildings, bare } = homesFor(helper(...areas), homes);
    const its = areas.includes('MONEY') ? [5_000, 6_000] : [0, 0];
    const said = [...buildings, ...bare].map((one) => [one.spentCents, one.otherIncomeCents]);
    expect(said).toEqual([its, its]);
  });
  it.each(helpers)('says what is broken only to whoever repairs it: %s %s', (...areas) => {
    const { buildings, bare } = homesFor(helper(...areas), homes);
    const broken = [...buildings, ...bare].map(({ name, repairs }) => [
      name,
      repairs.map(({ id }) => id),
    ]);
    const mends = areas.includes('REPAIRS');
    expect(broken).toEqual([
      ['Maple Court', mends ? ['roof'] : []],
      ['Oak Row', mends ? ['fence'] : []],
    ]);
  });
  it('says it to whoever runs the company', () => {
    expect(homesFor(manager, homes)).toEqual(homes);
  });
});

describe('a home, for a helper', () => {
  it.each(helpers)('has nothing of what isn’t theirs to work on: %s %s', (...areas) => {
    const seen = JSON.stringify(homeFor(helper(...areas), full));
    for (const area of AREAS) expect(OWN[area].test(seen), area).toBe(areas.includes(area));
    // A letter about a deposit is a file of the leases that says what was paid.
    expect(seen.includes('letter-78')).toBe(areas.includes('LEASING') && areas.includes('MONEY'));
    // Everybody knows the home, who lives there, and who comes and goes when.
    expect(homeFor(helper(...areas), full)).toMatchObject({
      name: 'Maple Court 2A',
      people: full.people,
      photos: 4,
      // What is written down about the home is for the whole team.
      ...{ notes: [note], noteCount: 5 },
      condition: full.condition,
      lease: { id: 'l-2a', leaves: '2027-01-10', next: { who: 'Next Nora', from: '2027-01-15' } },
    });
  });

  it('says what it rents for to whoever lets it or keeps the books', () => {
    const rent = (...areas: Area[]) => homeFor(helper(...areas), full).rentCents;
    expect([rent('REPAIRS'), rent('LEASING'), rent('MONEY')]).toEqual([0, 100_001, 100_001]);
  });

  it('says that nobody lives there, but never how the rent stands', () => {
    const repairs = helper('REPAIRS');
    expect(homeFor(repairs, vacant('2b')).state).toBe('vacant');
    for (const state of ['paid', 'way', 'late', 'due', 'none'] as const)
      expect(homeFor(repairs, home('2a', { state })).state).toBe('none');
  });

  it('doesn’t say that they stay: who comes next is somebody else, or nobody', () => {
    const next = { id: 'l-next', from: '2027-01-15', to: '2028-01-14', same: true, who: 'Alex' };
    const renewed = home('2a', { lease: { ...full.lease!, next } });
    expect(homeFor(helper('REPAIRS'), renewed).lease).toEqual({
      id: 'l-2a',
      from: '2026-01-01',
      to: null,
      monthly: null,
      leaves: '2027-01-10',
      next: null,
      offer: null,
    });
    expect(homeFor(helper('LEASING'), renewed).lease).toEqual(renewed.lease);
  });
});

describe('Today, for a helper', () => {
  const homes = homesOf(
    building([
      full,
      // Nobody lives here, and somebody was chosen.
      vacant('2b', {
        applicants: 2,
        applied: '2026-12-20',
        chosen: { who: 'Mia Moss', on: '2026-12-21' },
        repairs: [repair('fan', { title: 'Loud fan', bookedFor: '2026-12-28', vendor: 'Coolair' })],
      }),
      // They leave before long, and somebody else comes.
      home('2c', {
        people: [{ id: 't', name: 'Lee Lane', phone: null, email: null }],
        lease: { ...home('2c').lease!, to: '2027-01-05', leaves: '2027-01-05' },
      }),
      // Gone without anybody having recorded it.
      home('2d', {
        people: [{ id: 't', name: 'Ola Ode', phone: null, email: null }],
        lease: { ...home('2d').lease!, to: '2026-12-01', leaves: '2026-12-01' },
      }),
    ]),
  );
  const tasksFor = (who: { role: string; areas?: Area[] }) =>
    tasksOf(today(homesFor(who, homes), { who }));
  const said = ({ now, next }: ReturnType<typeof tasksOf>) => ({
    now: now.map(({ what }) => what),
    next: next.map(({ what }) => what),
  });

  it.each<[Area[], { now: string[]; next: string[] }]>([
    [
      ['REPAIRS'],
      {
        now: ['Leak 9', 'Condition to confirm'],
        next: ['Loud fan', 'Moves out', 'Moves out', 'Moves in'],
      },
    ],
    [
      ['LEASING'],
      {
        now: ['Condition to confirm', 'Moved out', 'Lease to write', '1 applicant to decline'],
        next: ['Moves out', 'Moves out', 'Moves in'],
      },
    ],
    [
      ['MONEY'],
      {
        now: ['$7,000.01 late', '$7,000.06 deposit to return'],
        next: ['Moves out', 'Moves out', 'Moves in'],
      },
    ],
  ])('has what waits for them, and who comes and goes: %s', (areas, tasks) => {
    const { now, next } = said(tasksFor(helper(...areas)));
    expect(now).toEqual(tasks.now);
    expect(next.sort()).toEqual([...tasks.next].sort());
  });

  it.each([AREAS.slice(), ...helpers])('leads nowhere they can’t go: %s %s %s', (...areas) => {
    const who = helper(...areas.filter(Boolean));
    const { now, next } = tasksFor(who);
    expect(now.length).toBeGreaterThan(0);
    for (const { act, look, what } of [...now, ...next]) {
      expect(looksOf(who), what).toContain(look);
      if (act && 'href' in act) expect(leads(who, act.href), act.href).toBe(true);
      if (act && 'form' in act)
        expect(areas).toContain(act.form.kind === 'reminder' ? 'MONEY' : 'REPAIRS');
    }
  });

  it('is what whoever runs the company sees when they do everything', () => {
    expect(said(tasksFor(helper(...AREAS)))).toEqual(said(tasksFor(manager)));
  });
});
