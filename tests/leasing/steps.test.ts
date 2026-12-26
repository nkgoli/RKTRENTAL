import { describe, expect, it } from 'vitest';
import {
  factsOf,
  incomeTimes,
  isToFill,
  isToRenew,
  marketScale,
  nearDay,
  onTime,
  rowOf,
  rowsOf,
  shortOf,
  type Row,
} from '@/lib/leasing/steps';
import { home, TODAY, until, vacant } from '../homes/sample';
import {
  applicant,
  invitedAs,
  leasing,
  listed,
  offer,
  paper,
  question,
  toFill,
  toRenew,
} from './sample';

const line = ({ at, text, status, who, act, done, mark }: Row) =>
  [at, text, status, who, act?.label ?? done ?? '', mark].join(' | ');
const said = (...openings: Parameters<typeof rowOf>[0][]) =>
  openings.map((opening) => line(rowOf(opening, TODAY)));
const next = (same: boolean) => ({
  ...{ id: 'n', from: '2027-02-01', to: '2028-01-31', who: 'Mia Chen' },
  same,
});
const draft = (renews: boolean) => ({
  ...{ id: 'd', from: '2027-02-01', who: 'Mia Chen', edited: TODAY },
  renews,
});

describe('which homes are in Leasing', () => {
  it('are to fill once nobody lives there for much longer', () => {
    for (const one of [
      vacant('a'),
      vacant('b', { starts: { id: 's', from: '2027-01-04', who: 'Mia Chen' } }),
      home('c', until('2027-05-31', null, '2027-05-31')),
      home('d', until('2027-01-31', next(false))),
      home('e', { ...until('2027-01-31'), draft: draft(false) }),
      // Still offered to everybody, whoever lives there.
      home('f', { listed: '2026-12-20' }),
    ]) {
      expect(isToFill(one), one.id).toBe(true);
      expect(isToRenew(one, TODAY), one.id).toBe(false);
    }
  });

  it('are to renew while there is something to agree on', () => {
    const renews = (...one: Parameters<typeof until>) => isToRenew(home('a', until(...one)), TODAY);
    // This month and the two after it.
    expect(renews('2027-02-28')).toBe(true);
    expect(renews('2027-03-01')).toBe(false);
    expect(renews('2027-01-31', next(true))).toBe(true);
    expect(renews('2027-09-30', null, null, offer())).toBe(true);
    expect(isToRenew(home('a', { ...until('2027-09-30'), draft: draft(true) }), TODAY)).toBe(true);
    // From month to month: only while an offer waits.
    expect(renews(null)).toBe(false);
    expect(renews(null, null, null, offer())).toBe(true);
    expect(renews(null, null, null, offer({ answer: 'declined', answered: TODAY }))).toBe(false);
    expect(renews('2027-01-31', null, null, offer({ answer: 'declined', answered: TODAY }))).toBe(
      true,
    );
  });
});

describe('how far a home is', () => {
  it('goes from vacant to moving in', () => {
    const invited = [invitedAs('ann'), invitedAs('bob', { state: 'expired', sent: null })];
    const chosen = applicant('mia', { chosen: '2026-12-23' });
    const leftOver = { people: [{ id: 'bo', name: 'Bo Lee' }], since: TODAY };
    expect(
      said(
        toFill('a'),
        toFill('b', { free: '2026-10-01', askCents: 0 }),
        toFill('c', {
          free: '2027-03-01',
          home: home('c', until('2027-02-28', null, '2027-02-28')),
        }),
        toFill('d', { invited }),
        toFill('e', { applicants: [applicant('ann')] }),
        toFill('f', { applicants: [applicant('ann'), applicant('bob')] }),
        toFill('g', { applicants: [applicant('ann'), chosen] }),
        toFill('h', { applicants: [chosen, { ...chosen, id: 'ben' }] }),
        toFill('i', { paper: paper() }),
        toFill('j', { paper: paper({ state: 'sent', signed: 1, of: 3 }) }),
        toFill('k', { paper: paper({ state: 'signed' }) }),
        // Somebody applied who didn't get it, before they moved in and after.
        toFill('l', { paper: paper({ state: 'signed' }), home: vacant('l', { leftOver }) }),
        toFill('m', {
          paper: paper({ state: 'signed', from: TODAY }),
          home: vacant('m', { leftOver }),
        }),
        // As long as nothing is signed, it isn't sure yet that they don't.
        toFill('n', { paper: paper({ state: 'sent', of: 2 }), home: vacant('n', { leftOver }) }),
      ),
    ).toEqual([
      '0 | Vacant | Vacant | $1,850 a month | List | vacant',
      '0 | Since Oct 1 | Vacant | No rent set | List | vacant',
      '0 | From Mar 1 | Free Mar 1 | $1,850 a month | List | ends',
      '0 | 1 invited | Vacant | $1,850 a month | List | vacant',
      '1 | 1 applicant | 1 applicant | $1,850 a month | Review | vacant',
      '1 | 2 applicants | 2 applicants | $1,850 a month | Compare | vacant',
      '2 | Yesterday | Chosen | Mia Lee | Write lease | vacant',
      '2 | Yesterday | Chosen | Mia Lee +1 | Write lease | vacant',
      '3 | Draft | Lease to finish | Mia Chen | Open lease | vacant',
      '3 | 1 of 3 signed | 1 of 3 signed | Mia Chen | Open lease | vacant',
      '4 | Feb 1 | Moves in Feb 1 | Mia Chen |  | paid',
      '4 | Feb 1 | Moves in Feb 1 | Mia Chen | Decline | paid',
      '4 | Dec 24 | Moved in Dec 24 | Mia Chen | Decline | paid',
      '3 | Sent | Sent | Mia Chen | Open lease | vacant',
    ]);
  });

  it('says that everybody can see it, and who waits for an answer', () => {
    const listing = listed();
    const over = question('cy', { answered: true });
    const invited = [invitedAs('ann'), invitedAs('bob')];
    expect(
      said(
        toFill('a', { listing }),
        toFill('b', { listing, free: '2026-10-01', invited }),
        toFill('c', { listing, invited, questions: [question('dee'), over] }),
        toFill('d', { listing, questions: [question('dee'), question('ed'), over] }),
        // Closed since then, but they still wait.
        toFill('e', { questions: [question('dee')] }),
        toFill('f', { questions: [over] }),
        toFill('g', { listing, questions: [question('dee')], applicants: [applicant('ann')] }),
      ).map((line) => line.split(' | ').filter((_, index) => [0, 1, 4].includes(index))),
    ).toEqual([
      ['0', 'Listed', 'Invite'],
      ['0', 'Listed · 2 invited', 'Invite'],
      ['0', 'Listed · 1 question', 'Answer'],
      ['0', 'Listed · 2 questions', 'Answer'],
      ['0', '1 question', 'Answer'],
      ['0', 'Vacant', 'List'],
      ['1', '1 applicant', 'Review'],
    ]);
  });

  it('goes from ending to renewed', () => {
    expect(
      said(
        toRenew('a'),
        toRenew('b', { to: '2026-12-20' }),
        toRenew('c', { to: null }),
        toRenew('d', { offer: offer() }),
        toRenew('e', { offer: offer({ reminded: TODAY }) }),
        toRenew('f', { offer: offer({ answer: 'declined', answered: TODAY }) }),
        toRenew('g', { offer: offer({ answer: 'agreed', answered: TODAY }) }),
        toRenew('h', { paper: paper({ state: 'unsent' }) }),
        toRenew('i', { paper: paper({ state: 'declined' }) }),
        toRenew('j', { paper: paper({ state: 'signed' }) }),
        toRenew('k', { paper: paper({ state: 'signed', to: null }) }),
      ),
    ).toEqual([
      '0 | Jan 31 | Ends Jan 31 | Alex Rivera | Offer | ends',
      '0 | Dec 20 | Ended Dec 20 | Alex Rivera | Offer | ends',
      '0 | Monthly | Month to month | Alex Rivera | Offer | way',
      '1 | Tuesday | Offered | Alex Rivera | Remind | ends',
      '1 | Tuesday | Offered | Alex Rivera | Reminded | ends',
      '1 | Declined | Declined | Alex Rivera | Offer again | ends',
      '2 | Today | Agreed | Alex Rivera | Write lease | ends',
      '3 | Not sent | Not sent | Alex Rivera | Open lease | ends',
      '3 | Declined | Declined | Alex Rivera | Open lease | ends',
      '4 | To Jan 2028 | Renewed | Alex Rivera |  | paid',
      '4 | Monthly | Renewed | Alex Rivera |  | paid',
    ]);
  });

  it('leads to the lease where it is written, or read', () => {
    const href = (opening: Parameters<typeof rowOf>[0]) => {
      const { act } = rowOf(opening, TODAY);
      return act?.kind === 'link' ? act.href : act?.kind;
    };
    expect(href(toFill('a', { paper: paper() }))).toBe('/leases/new?draft=next');
    expect(href(toFill('a', { paper: paper({ state: 'sent' }) }))).toBe('/leases/next');
    expect(href(toRenew('a', { offer: offer({ answer: 'agreed', answered: TODAY }) }))).toBe(
      '/leases/new?renew=l-a',
    );
    expect(href(toFill('a', { applicants: [applicant('ann')] }))).toBe('compare');
  });

  it('has the most pressing first, and what is finished last', () => {
    const { openings, today } = leasing([
      toFill('10', { free: '2026-10-01' }),
      toFill('9', { free: '2026-10-01' }),
      toFill('3', { free: '2027-03-01' }),
      toFill('2', { paper: paper({ state: 'signed', from: '2027-02-01' }) }),
      toFill('1', { paper: paper({ state: 'signed', from: '2027-01-04' }) }),
      toRenew('5', { to: '2027-02-28' }),
      toRenew('6', { to: '2027-01-31' }),
    ]);
    const order = (group: 'fill' | 'renew') =>
      rowsOf({ openings, today }, group).map(({ opening }) => opening.home.id);
    expect(order('fill')).toEqual(['9', '10', '3', '1', '2']);
    expect(order('renew')).toEqual(['6', '5']);
  });
});

describe('the applicants side by side', () => {
  const rules = { incomeTimes: 3, credit: 700 };

  it('are measured by the rules, and shown only what somebody said', () => {
    const facts = factsOf(
      [
        applicant('ann'),
        applicant('bob', { incomeCents: 550_000, credit: 699, evictions: 'review' }),
        applicant('cy', { incomeCents: null, credit: null, evictions: null, stage: 'screening' }),
      ],
      { askCents: 185_000, rules, today: TODAY },
    );
    expect(
      facts.map(({ label, values }) => [
        label,
        ...values.map(({ text, bad }) => (bad ? `${text}!` : text)),
      ]),
    ).toEqual([
      ['Income', '4× rent', '2.9× rent!', ''],
      ['Credit', '742', '699!', 'Waiting'],
      ['Background', 'Clear', 'Clear', 'Clear'],
      ['Evictions', 'Clear', 'Review!', ''],
      ['Moves in', 'Jan 15', 'Jan 15', 'Jan 15'],
      ['Applied', 'Dec 20', 'Dec 20', 'Dec 20'],
    ]);
    const bare = applicant('ann', {
      ...{ credit: null, background: null, evictions: null, movesIn: null },
    });
    expect(
      factsOf([bare], { askCents: 0, rules, today: TODAY }).map(({ label, values }) => [
        label,
        values[0].text,
      ]),
    ).toEqual([
      ['Income', '$7,400'],
      ['Applied', 'Dec 20'],
    ]);
  });

  it('meet a rule exactly, and nothing without one', () => {
    const one = applicant('ann', { incomeCents: 555_000, credit: 700 });
    expect(shortOf(one, 185_000, rules)).toMatchObject({ income: false, credit: false });
    expect(shortOf(one, 185_001, rules).income).toBe(true);
    expect(
      shortOf(applicant('bob', { incomeCents: 1, credit: 300 }), 185_000, {
        ...{ incomeTimes: null, credit: null },
      }),
    ).toMatchObject({ income: false, credit: false });
    // Never rounded up to what they don't have.
    expect(incomeTimes(554_999, 185_000)).toBe('2.9× rent');
    expect(incomeTimes(555_000, 185_000)).toBe('3× rent');
  });
});

it('counts the months that were paid in time, and leaves out those without rent', () => {
  expect(onTime({ year: ['none', 'none', 'paid', 'slow', 'late', 'paid', 'due', 'way'] })).toEqual({
    good: 2,
    of: 4,
  });
  expect(onTime({ year: [] })).toEqual({ good: 0, of: 0 });
});

it('has a rent on the scale of the market, whichever side of it it is on', () => {
  const at = (cents: number) => {
    const { from, to, at: mark } = marketScale(cents, 150_000, 200_000);
    return [from, to, mark].map((value) => value && Math.round(value));
  };
  expect(at(175_000)).toEqual([0, 100, 50]);
  expect(at(150_000)).toEqual([0, 100, 0]);
  expect(at(200_000)).toEqual([0, 100, 100]);
  expect(at(125_000)).toEqual([33, 100, 0]);
  expect(at(250_000)).toEqual([0, 50, 100]);
  // Far outside, the market stays wide enough to read.
  expect(at(900_000)).toEqual([0, 40, 100]);
  expect(at(100)).toEqual([60, 100, 0]);
  expect(at(0)).toEqual([0, 100, null]);
});

it('says a year only where it is not clear', () => {
  expect(nearDay('2027-02-28', TODAY)).toBe('Feb 28');
  expect(nearDay('2027-12-31', TODAY)).toBe('Dec 31, 2027');
  expect(nearDay('2025-12-31', TODAY)).toBe('Dec 31, 2025');
});
