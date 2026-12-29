import { describe, expect, it } from 'vitest';
import { isHome } from '@/lib/homes/look';
import type { Home, Homes, OpenRepair } from '@/lib/homes/types';
import { ago, ahead, tasksOf, waitingIn, withDone, type Task, type Today } from '@/lib/today/tasks';
import {
  building,
  condition,
  deposit,
  home,
  homesOf,
  message,
  repair,
  site,
  today,
  TODAY,
  until,
  vacant,
} from '../homes/sample';

const office = (homes: Home[], over: Partial<Today> = {}) => today(homesOf(building(homes)), over);
const listed = (homes: Home[], over?: Partial<Today>) => tasksOf(office(homes, over));
const lines = (tasks: Task[]) =>
  tasks.map(({ at, what, when, act, done }) =>
    [at && isHome(at) ? at.no : '', what, when, act?.label ?? done ?? ''].join(' | '),
  );
const late = (id: string, lateSince: string, over: Partial<Home> = {}) =>
  home(id, { state: 'late', openCents: 99_750, owesCents: 99_750, lateSince, ...over });
/** Something broken, called by its name. */
const broken = (title: string, over: Partial<OpenRepair> = {}) => repair(title, { title, ...over });
const draft = (from: string, who = 'Sam Reed') => ({
  id: 'd',
  from,
  who,
  edited: '2026-12-20',
  renews: false,
});

describe('what waits', () => {
  it('stands in the order of how pressing it is, and the longest first', () => {
    const { now, next } = listed(
      [
        vacant('1a', { applicants: 3, applied: '2026-12-21' }),
        home('1b', until('2026-12-20')),
        vacant('1c', { draft: draft('2027-01-04') }),
        home('2a', { repairs: [broken('tap', { since: '2026-12-23' })] }),
        home('2b', { repairs: [broken('door', { since: '2026-12-01' })] }),
        home('2c', {
          repairs: [broken('sink', { status: 'ASSIGNED', bookedFor: '2026-12-23', vendor: 'Ann' })],
        }),
        late('3a', '2026-12-05'),
        late('3b', '2026-12-01'),
        home('4a', { repairs: [broken('heat', { urgent: true, since: TODAY })] }),
        home('4b', {}),
      ],
      {
        toSign: [{ lease: 'l9', home: '4b', who: 'Mia Chen', sent: '2026-12-22' }],
        trouble: 'The last email failed.',
      },
    );
    expect(lines(now)).toEqual([
      '4A | heat | Today | Assign',
      '3B | $997.50 late | 23 days | Remind',
      '3A | $997.50 late | 19 days | Remind',
      '2C | sink | Yesterday | Done',
      '2B | door | Dec 1 | Assign',
      '2A | tap | Yesterday | Assign',
      '4B | Lease to sign | Tuesday | Sign',
      '1B | Lease ended | Sunday | Renew',
      '1C | Lease to finish | From Jan 4 | Open',
      '1A | 3 applicants | Monday | Compare',
      ' | The last email failed. |  | Open',
    ]);
    expect(next).toEqual([]);
    expect(waitingIn(now)).toBe(11);
  });

  it('leads to where it is done', () => {
    const { now } = listed(
      [
        vacant('1a', { applicants: 1, applied: TODAY }),
        home('1b', until('2026-12-20')),
        vacant('1c', { draft: draft('2026-12-20') }),
        home('2a', { repairs: [broken('tap')] }),
        late('3a', '2026-12-01'),
        home('4a', until('2027-05-31', null, '2026-12-20')),
        home('4b', {}),
      ],
      { toSign: [{ lease: 'l9', home: '4b', who: 'Mia Chen', sent: TODAY }], trouble: 'Oh no.' },
    );
    expect(
      now.map(({ at, act }) => [at?.id, act && ('href' in act ? act.href : act.form)]),
    ).toEqual([
      ['3a', { kind: 'reminder' }],
      ['2a', { kind: 'repair', repair: 'tap', stage: 'BOOKED' }],
      ['4b', '/sign/leases/l9'],
      ['1b', '/leasing?home=1b'],
      ['4a', '/tenants/t-4a#move-dates'],
      ['1c', '/leases/new?draft=d'],
      ['1a', '/leasing?home=1a'],
      [undefined, '/notifications/automatic'],
    ]);
  });

  it('is nothing where somebody has seen to it', () => {
    const next = { id: 'l2', from: '2027-01-01', to: '2027-12-31', same: true, who: 'Alex Rivera' };
    const { now, next: soon } = listed([
      home('paid'),
      home('sent', { state: 'way', openCents: 185_000 }),
      home('due', { state: 'due', openCents: 185_000 }),
      home('monthly', until(null)),
      home('renewed', until('2026-12-31', next)),
      home('later', until('2027-03-31')),
      home('sent-out', { repairs: [broken('a', { status: 'IN_PROGRESS' })] }),
      home('far', { repairs: [broken('b', { status: 'ASSIGNED', bookedFor: '2027-02-15' })] }),
      // Most applicants asked for a home that is let by now.
      home('let', { applicants: 4, applied: TODAY }),
      vacant('empty'),
      vacant('spring', { draft: draft('2027-03-01'), applicants: 4, applied: TODAY }),
    ]);
    expect([...now, ...soon]).toEqual([]);
  });

  it('is a question about a home that is offered, until somebody has signed for it', () => {
    const asked = { count: 2, since: '2026-12-21' };
    const { now } = listed([
      vacant('1a', { asked, applicants: 1, applied: TODAY }),
      home('1b', { ...until('2027-04-30', null, '2027-04-30'), asked: { ...asked, count: 1 } }),
      vacant('2a', { asked, starts: { id: 's', from: '2027-02-01', who: 'Mia Chen' } }),
      home('2b', { repairs: [broken('tap')] }),
      home('3a', until('2026-12-20')),
    ]);
    expect(lines(now)).toEqual([
      '2B | tap | Sunday | Assign',
      '1A | 2 questions | Monday | Answer',
      '1B | 1 question | Monday | Answer',
      '3A | Lease ended | Sunday | Renew',
      '1A | 1 applicant | Today | Review',
    ]);
    expect(now[1]).toMatchObject({
      where: ['Maple Court', 'Listing'],
      act: { href: '/leasing?home=1a' },
    });
  });

  it('is a move that the tenants have confirmed and the landlord has not', () => {
    const by = '2026-12-22';
    const { now, next } = listed([
      home('1a', {
        ...until('2026-12-20'),
        condition: [
          condition('MOVE_IN', { TENANT: by, LANDLORD: by }),
          condition('MOVE_OUT', { TENANT: by }, { leaseId: 'l-1a', who: ['Dana Das', 'Bo Lind'] }),
        ],
      }),
      // Somebody who has just left, from a home that is free by now.
      vacant('1b', { condition: [condition('MOVE_OUT', { TENANT: TODAY }, { leaseId: 'l-1b' })] }),
      home('2a', { condition: [condition('MOVE_IN', { LANDLORD: by })] }),
      home('2b', { condition: [condition('MOVE_IN'), condition('MOVE_OUT', null)] }),
      // Their deposit was settled first.
      home('2c', {
        condition: [
          condition(
            'MOVE_OUT',
            {},
            { progress: { ...condition('MOVE_OUT', { TENANT: by }).progress!, closed: true } },
          ),
        ],
      }),
    ]);
    expect(lines(now)).toEqual([
      '1A | Condition to confirm | Tuesday | Review',
      '1B | Condition to confirm | Today | Review',
      '1A | Lease ended | Sunday | Renew',
    ]);
    expect(now[0]).toMatchObject({
      where: ['Maple Court', 'Dana Das'],
      act: { href: '/leases/l-1a/condition?at=move-out' },
    });
    expect(next).toEqual([]);
  });

  it('is a deposit that has to go back, in red once its last day has passed', () => {
    const { now, next } = listed([
      vacant('1a', {
        applicants: 2,
        applied: '2026-12-01',
        deposits: [deposit({ leaseId: 'l-1a', cents: 76_250 })],
      }),
      // Somebody else lives there by now. The last day is today.
      home('1b', { deposits: [deposit({ leaseId: 'l-1b', due: TODAY })] }),
      vacant('2a', { deposits: [deposit({ due: '2026-12-10', who: ['Mia Chen', 'Sam Reed'] })] }),
      late('2b', '2026-12-05'),
      // No law of this state says when.
      vacant('3a', { deposits: [deposit({ due: null })] }),
      vacant('3b', {
        deposits: [deposit({ sent: TODAY }), deposit({ short: 5_000, sent: TODAY })],
      }),
    ]);
    expect(lines(now)).toEqual([
      '2B | $997.50 late | 19 days | Remind',
      '2A | $1,850 deposit to return | By Dec 10 | Open',
      '3A | $1,850 deposit to return | Sunday | Open',
      '1B | $1,850 deposit to return | By Dec 24 | Open',
      '1A | $762.50 deposit to return | By Jan 19 | Open',
      '1A | 2 applicants | Dec 1 | Compare',
    ]);
    expect(now.map(({ mark }) => mark).slice(0, 5)).toEqual([
      'late',
      'late',
      'soon',
      'soon',
      'soon',
    ]);
    expect(now[4]).toMatchObject({
      where: ['Maple Court', 'Alex Rivera'],
      act: { href: '/leases/l-1a/deposit' },
    });
    expect(now[1].where).toEqual(['Maple Court', 'Mia Chen']);
    expect(next).toEqual([]);
  });

  it('is a message, right after the rent that is late', () => {
    const { now } = listed(
      [
        home('1a'),
        late('2a', '2026-12-05'),
        home('2b', { repairs: [broken('door', { status: 'ASSIGNED', bookedFor: '2026-12-01' })] }),
      ],
      { messages: [message()] },
    );
    expect(lines(now)).toEqual([
      '2A | $997.50 late | 19 days | Remind',
      '1A | Message from Alex Rivera | Yesterday | Reply',
      '2B | door | Dec 1 | Done',
    ]);
    expect(now[1]).toMatchObject({
      where: ['Maple Court', 'When does the painter come?'],
      act: { href: '/inbox?with=t-1a' },
      mark: 'plain',
    });
    expect(waitingIn(now)).toBe(3);
  });

  it('is a message of somebody who has moved out, or never lived here', () => {
    const shared = { unitId: '1a', name: 'Maple Court 1A', no: '1A', left: true };
    const { now } = listed([home('1a')], { messages: [message({ home: shared })] });
    // Somebody else lives there now.
    expect(now[0].at).toBeNull();
    expect(now[0].where).toEqual(['Maple Court 1A', 'When does the painter come?']);
    const [alone] = listed([], { messages: [message({ home: null })] }).now;
    expect(alone.at).toBeNull();
    expect(alone.where).toEqual(['When does the painter come?']);
  });

  it('is one line for several messages, since the one that has waited longest', () => {
    const from = (by: string, day: string) =>
      message({ members: by, names: [by], by, day: `2026-12-${day}` });
    const { now } = listed([home('1a')], {
      messages: [
        from('Kim Lee', '24'),
        // In a conversation of two, and alone.
        from('Dana Das', '23'),
        { ...from('Dana Das', '22'), members: 'dana,sam', names: ['Sam Reed', 'Dana Das'] },
        from('Mia Chen', '21'),
      ],
    });
    expect(lines(now)).toEqual([' | New messages | Monday | Read']);
    expect(now[0]).toMatchObject({
      at: null,
      where: ['Kim Lee', 'Dana Das', 'Mia Chen'],
      act: { href: '/inbox' },
    });
    const many = Array.from({ length: 9 }, (_, index) => from(`Tenant ${index}`, '20'));
    expect(listed([], { messages: many }).now[0].where).toHaveLength(5);
  });

  it('is late since today where the day it was due is not over yet', () => {
    const { now } = listed([late('3a', TODAY), late('3b', '2026-12-25'), late('3c', '2026-12-23')]);
    expect(lines(now)).toEqual([
      '3C | $997.50 late | 1 day | Remind',
      '3A | $997.50 late | Today | Remind',
      '3B | $997.50 late | Today | Remind',
    ]);
  });

  it('is a reminder no more on the day one went out', () => {
    const { now } = listed([
      late('3a', '2026-12-01', { reminded: TODAY }),
      late('3b', '2026-12-01'),
    ]);
    expect(lines(now)).toEqual([
      '3A | $997.50 late | 23 days | Sent',
      '3B | $997.50 late | 23 days | Remind',
    ]);
    expect(waitingIn(now)).toBe(1);
  });

  it('has the applicants once the tenants have given notice', () => {
    const { now, next } = listed([
      home('1a', { ...until('2027-04-30', null, '2027-01-15'), applicants: 2, applied: TODAY }),
    ]);
    expect(lines(now)).toEqual(['1A | 2 applicants | Today | Compare']);
    expect(lines(next)).toEqual(['1A | Moves out | Fri, Jan 15 | ']);
  });

  it('has those who are left over once somebody else got it', () => {
    const [bo, cy] = ['Bo Lee', 'Cy Lee'].map((name) => ({ id: name, name }));
    const { now } = listed([
      home('1a', { leftOver: { people: [bo], since: TODAY } }),
      vacant('1b', { applicants: 1, applied: TODAY }),
      vacant('1c', {
        starts: { id: 'l2', from: '2027-01-15', who: 'Mia Chen' },
        leftOver: { people: [bo, cy], since: '2026-12-22' },
      }),
    ]);
    // They have waited for longer than anybody, but nothing hangs on it.
    expect(lines(now)).toEqual([
      '1B | 1 applicant | Today | Review',
      '1C | 2 applicants to decline | Tuesday | Decline',
      '1A | 1 applicant to decline | Today | Decline',
    ]);
    expect(now.slice(1).map(({ where, act }) => [where, act])).toEqual([
      [['Maple Court'], { label: 'Decline', href: '/leasing?home=1c' }],
      [['Maple Court', 'Bo Lee'], { label: 'Decline', href: '/leasing?home=1a' }],
    ]);
  });
});

describe('a new lease', () => {
  const offer = (answer: 'agreed' | 'declined' | null, answered: string | null = null) => ({
    ...{ id: 'o', rentCents: 188_000, until: '2027-12-31', sent: '2026-12-10', reminded: null },
    ...{ answer, answered },
  });
  const offered = (id: string, to: string | null, given: ReturnType<typeof offer>) =>
    home(id, until(to, null, null, given));

  it('is to be written once somebody was chosen, or the tenants have agreed', () => {
    const chosen = { who: 'Mia Chen +1', on: '2026-12-22' };
    const { now } = listed([
      vacant('1a', { chosen, applicants: 2, applied: TODAY }),
      home('1b', { ...until('2027-04-30', null, '2027-04-30'), chosen }),
      offered('2a', '2027-05-31', offer('agreed', '2026-12-23')),
      // Somebody wrote it down for the time after these tenants, who stay.
      home('2b', { chosen }),
      vacant('3a', { chosen, draft: draft('2027-01-04') }),
    ]);
    expect(lines(now)).toEqual([
      '2A | New lease agreed | Yesterday | Write lease',
      '1A | Lease to write | Tuesday | Open',
      '1B | Lease to write | Tuesday | Open',
      '3A | Lease to finish | From Jan 4 | Open',
    ]);
    expect(now.map(({ where }) => where.at(-1))).toEqual([
      'Alex Rivera',
      'Mia Chen +1',
      'Mia Chen +1',
      'Sam Reed',
    ]);
    expect(now.slice(0, 2).map(({ act }) => act && 'href' in act && act.href)).toEqual([
      '/leases/new?renew=l',
      '/leasing?home=1a',
    ]);
  });

  it('is the tenants’ turn while they have an offer, and ours once they said no', () => {
    const { now, next } = listed([
      offered('1a', '2026-12-20', offer(null)),
      offered('1b', '2026-12-31', offer(null)),
      offered('2a', '2027-05-31', offer(null)),
      offered('2b', '2027-05-31', offer('declined', TODAY)),
      // They go on from month to month.
      offered('3a', null, offer('declined', TODAY)),
      home('3b', until('2027-05-31', null, '2027-05-31', offer('declined', TODAY))),
    ]);
    expect(lines(now)).toEqual([
      '2B | New lease declined | Today | Open',
      '1A | Lease ended | Sunday | Offered',
    ]);
    expect(lines(next)).toEqual(['1B | Lease ends | Thu, Dec 31 | Offered']);
    expect(waitingIn(now)).toBe(1);
  });
});

describe('what comes up', () => {
  it('is what happens within thirty days, by its day', () => {
    const { now, next } = listed([
      home('1a', until('2026-12-31')),
      home(
        '1b',
        until('2026-12-31', {
          id: 'n',
          from: '2027-01-02',
          to: null,
          same: false,
          who: 'Mia Chen',
        }),
      ),
      home('2a', {
        repairs: [broken('sink', { status: 'ASSIGNED', bookedFor: TODAY, vendor: 'Ann' })],
      }),
      vacant('2b', { starts: { id: 's', from: '2026-12-25', who: 'Sam Reed' } }),
      home('3a', until('2027-01-23')),
      home('3b', until('2027-01-24')),
    ]);
    expect(now).toEqual([]);
    expect(lines(next)).toEqual([
      '2A | sink | Today | ',
      '2B | Moves in | Tomorrow | ',
      '1A | Lease ends | Thu, Dec 31 | Renew',
      '1B | Moves in | Sat, Jan 2 | ',
      '3A | Lease ends | Sat, Jan 23 | Renew',
    ]);
    expect(next.map(({ where }) => where.at(-1))).toEqual([
      'Ann',
      'Sam Reed',
      'Alex Rivera',
      'Mia Chen',
      'Alex Rivera',
    ]);
  });
});

describe('a building on its own', () => {
  const roof = broken('roof', { urgent: true, since: TODAY });
  const lift = broken('lift', {
    ...{ status: 'ASSIGNED', vendor: 'Keyline Services', bookedFor: '2026-12-28' },
  });
  const fence = broken('fence', { since: '2026-12-22' });
  const homes = (repairs: OpenRepair[]) =>
    homesOf(building([home('1a', { repairs: [broken('tap')] })], { repairs }));
  const bare = [site({ id: 'oak', name: 'Oak Row', repairs: [fence] })];
  const { now, next } = tasksOf(today({ ...homes([roof, lift]), bare }));
  const placed = (tasks: Task[]) => tasks.map(({ at, what, where }) => [at?.id, what, ...where]);

  it('waits for somebody to be sent, as a home does', () => {
    expect(placed(now)).toEqual([
      ['maple', 'roof', 'Maple Court', 'Whole building'],
      ['1a', 'tap', 'Maple Court', 'Alex Rivera'],
      ['oak', 'fence', 'Oak Row', 'Whole building'],
    ]);
    expect(now[0]).toMatchObject({
      ...{ mark: 'late', when: 'Today', look: 'repairs' },
      act: { label: 'Assign', form: { kind: 'repair', repair: 'roof', stage: 'BOOKED' } },
    });
    expect(placed(next)).toEqual([['maple', 'lift', 'Maple Court', 'Keyline Services']]);
    expect(waitingIn(now)).toBe(3);
  });

  it('is done where it stood, once somebody has seen to it', () => {
    const booked = { ...roof, status: 'ASSIGNED', bookedFor: '2026-12-29' } as const;
    const after = (repairs: OpenRepair[]) => {
      const homesNow = { ...homes(repairs), bare };
      const seen = withDone(now, tasksOf(today(homesNow)).now, homesNow);
      return seen.map(({ at, what, done }) => [at?.id, what, done]);
    };
    expect(after([booked, lift])[0]).toEqual(['maple', 'roof', 'Assigned']);
    expect(after([lift])[0]).toEqual(['maple', 'roof', 'Done']);
  });
});

describe('what was done', () => {
  const before = office([
    late('1a', '2026-12-01'),
    late('1b', '2026-12-02'),
    home('2a', { repairs: [broken('tap')] }),
    home('2b', { repairs: [broken('door')] }),
  ]);
  const shown = (homes: Homes) =>
    lines(withDone(tasksOf(before).now, tasksOf(today(homes)).now, homes));

  it('stays where it was, with what became of it', () => {
    expect(
      shown(
        homesOf(
          building([
            home('1a'),
            late('1b', '2026-12-02', { openCents: 50_000 }),
            home('2a', {
              repairs: [broken('tap', { status: 'ASSIGNED', bookedFor: '2026-12-30' })],
            }),
            home('2b'),
          ]),
        ),
      ),
    ).toEqual([
      '1A | $997.50 paid |  | Paid',
      '1B | $500 late | 22 days | Remind',
      '2A | tap |  | Assigned',
      '2B | door |  | Done',
    ]);
  });

  it('is said of rent that nobody paid only as done, and of nothing that is still open', () => {
    expect(
      shown(
        homesOf(
          building([
            home('1a', { state: 'none' }),
            late('1b', '2026-12-02'),
            home('2a'),
            home('2b'),
          ]),
        ),
      ).slice(0, 2),
    ).toEqual(['1A | $997.50 late |  | Done', '1B | $997.50 late | 22 days | Remind']);
  });

  it('comes before what is new of the same kind', () => {
    expect(
      shown(
        homesOf(
          building([
            late('0a', '2026-11-01'),
            home('1a'),
            late('1b', '2026-12-02'),
            home('2a', { repairs: [broken('tap')] }),
            home('2b', { repairs: [broken('door')] }),
          ]),
        ),
      ).map((line) => line.slice(0, 2)),
    ).toEqual(['1A', '1B', '0A', '2A', '2B']);
  });
});

it('says days the way people do', () => {
  const days = (word: typeof ago, ...list: string[]) => list.map((day) => word(day, TODAY));
  expect(days(ago, TODAY, '2026-12-23', '2026-12-18', '2026-12-17', '2025-12-24')).toEqual([
    'Today',
    'Yesterday',
    'Friday',
    'Dec 17',
    'Dec 24, 2025',
  ]);
  expect(days(ahead, TODAY, '2026-12-25', '2026-12-26')).toEqual([
    'Today',
    'Tomorrow',
    'Sat, Dec 26',
  ]);
});
