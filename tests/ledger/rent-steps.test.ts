import { describe, expect, it } from 'vitest';
import {
  addMonths,
  dayAfter,
  dayBefore,
  dueDateIn,
  highestRent,
  missingRent,
  monthKey,
  priceOf,
  readSteps,
  rentChanges,
  rentDueIn,
  rentForDays,
  rentMonthOn,
  rentOn,
  rentStartsOn,
  type LedgerCharge,
  type RentSchedule,
  type RentStep,
} from '@/lib/ledger/core';
import { missingFirstRent } from '@/lib/ledger/lease-setup';
import {
  changeDays,
  changeText,
  comingRent,
  daysToChoose,
  movedAlong,
  rentToday,
  startingOn,
  storedRent,
  withoutChange,
  withRent,
  type RentUpdate,
} from '@/lib/ledger/steps';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Three years at $1,500, due on the 1st. */
const lease = (change: Partial<RentSchedule> = {}): RentSchedule => ({
  id: 'l1',
  status: 'ACTIVE',
  term: 'FIXED',
  startDate: d('2026-09-01'),
  endDate: d('2029-08-31'),
  monthlyRentCents: 150_000,
  rentDueDay: 1,
  steps: null,
  extras: [],
  lateFeeCents: 0,
  graceDays: 5,
  nextStart: null,
  ...change,
});
const step = (from: string, rent: number, dueDay = 1): RentStep => ({
  from: d(from),
  rentCents: rent * 100,
  dueDay,
});
const said = (steps: readonly RentStep[]) =>
  steps.map(({ from, rentCents, dueDay }) => [iso(from), rentCents / 100, dueDay]);

describe('another rent or due day', () => {
  const START = ['2026-09-01', 1500, 1];
  const changed = (
    update: Omit<RentUpdate, 'from'> & { from: string | null },
    steps: RentStep[] | null = null,
    today = '2027-03-10',
  ) =>
    said(
      withRent(
        lease({ steps }),
        { ...update, from: update.from === null ? null : d(update.from) },
        d(today),
      ),
    );

  it('counts from a month on, or all along', () => {
    expect(changed({ from: '2027-04-01', rentCents: 160_000 })).toEqual([
      START,
      ['2027-04-01', 1600, 1],
    ]);
    expect(changed({ from: '2027-04-01', dueDay: 5 })).toEqual([START, ['2027-04-01', 1500, 5]]);
    expect(changed({ from: null, rentCents: 160_000 })).toEqual([['2026-09-01', 1600, 1]]);
    expect(changed({ from: '2026-09-01', dueDay: 3 })).toEqual([['2026-09-01', 1500, 3]]);
    // Before its first day there is no month of rent.
    expect(changed({ from: '2020-01-01', rentCents: 90_000 })).toEqual([['2026-09-01', 900, 1]]);
    expect(changed({ from: '2027-04-01', rentCents: 150_000 })).toEqual([START]);
  });

  it('replaces what was asked for since, and leaves what is planned', () => {
    const steps = [
      step('2026-09-01', 1500),
      step('2027-01-01', 1600),
      step('2027-06-01', 1700),
      step('2027-09-01', 1800),
    ];
    const PLANNED = [
      ['2027-06-01', 1700, 1],
      ['2027-09-01', 1800, 1],
    ];
    expect(changed({ from: '2026-12-01', rentCents: 155_000 }, steps)).toEqual([
      START,
      ['2026-12-01', 1550, 1],
      ...PLANNED,
    ]);
    expect(changed({ from: null, rentCents: 155_000 }, steps)).toEqual([
      ['2026-09-01', 1550, 1],
      ...PLANNED,
    ]);
    // One on the same day is that one, put right.
    expect(changed({ from: '2027-06-01', rentCents: 165_000 }, steps)).toEqual([
      START,
      ['2027-01-01', 1600, 1],
      ['2027-06-01', 1650, 1],
      PLANNED[1],
    ]);
    // Nothing is left of one that says the same as what comes before it.
    expect(changed({ from: '2027-04-01', rentCents: 170_000 }, steps)).toEqual([
      START,
      ['2027-01-01', 1600, 1],
      ['2027-04-01', 1700, 1],
      PLANNED[1],
    ]);
  });

  it('keeps the rent and the due day apart', () => {
    const steps = [step('2026-09-01', 1500), step('2027-06-01', 1500, 15)];
    expect(changed({ from: '2027-04-01', rentCents: 160_000 }, steps)).toEqual([
      START,
      ['2027-04-01', 1600, 1],
      ['2027-06-01', 1600, 15],
    ]);
    const raised = [step('2026-09-01', 1500), step('2027-06-01', 1700)];
    // What is planned begins with a month of rent as well, whenever those begin by then.
    expect(changed({ from: '2027-04-01', dueDay: 15 }, raised)).toEqual([
      START,
      ['2027-04-01', 1500, 15],
      ['2027-06-15', 1700, 15],
    ]);
    expect(changed({ from: null, dueDay: 15 }, raised)).toEqual([
      ['2026-09-01', 1500, 15],
      ['2027-06-15', 1700, 15],
    ]);
  });

  it('can be taken away again', () => {
    const steps = [
      step('2026-09-01', 1500),
      step('2027-06-01', 1700),
      step('2027-08-01', 1700, 15),
      step('2027-12-15', 1800, 15),
    ];
    const without = (day: string) => said(withoutChange(lease({ steps }), d(day), d('2027-03-10')));
    expect(without('2027-06-01')).toEqual([
      START,
      ['2027-08-01', 1500, 15],
      ['2027-12-15', 1800, 15],
    ]);
    expect(without('2027-08-01')).toEqual([
      START,
      ['2027-06-01', 1700, 1],
      ['2027-12-01', 1800, 1],
    ]);
    expect(without('2027-12-15')).toEqual(said(steps.slice(0, 3)));
  });

  it('goes on in order when a planned one would begin before the last', () => {
    // From March 15 it is due on the 20th, and from March 20 it costs more.
    const steps = [
      step('2026-09-15', 1500, 15),
      step('2027-03-15', 1500, 20),
      step('2027-03-20', 1600, 20),
    ];
    const own = lease({ startDate: d('2026-09-15'), rentDueDay: 15, steps });
    expect(said(withRent(own, { from: d('2027-03-15'), dueDay: 1 }, d('2027-01-10')))).toEqual([
      ['2026-09-15', 1500, 15],
      ['2027-03-15', 1500, 1],
      ['2027-04-01', 1600, 1],
    ]);
  });

  it('follows the first day of the lease', () => {
    const steps = [step('2026-09-01', 1500), step('2027-01-01', 1600), step('2027-06-01', 1700)];
    const starting = (day: string) => said(startingOn(steps, d(day)));
    expect(starting('2026-08-10')[0]).toEqual(['2026-08-10', 1500, 1]);
    expect(starting('2026-08-10')).toHaveLength(3);
    expect(starting('2027-01-01')).toEqual([
      ['2027-01-01', 1600, 1],
      ['2027-06-01', 1700, 1],
    ]);
    expect(starting('2027-07-20')).toEqual([['2027-07-20', 1700, 1]]);
  });

  it('is stored beside what counts today', () => {
    const steps = [step('2026-09-01', 1500), step('2027-06-01', 1650.5, 5)];
    expect(storedRent(steps, d('2027-05-31'))).toEqual({
      monthlyRent: '1500.00',
      rentDueDay: 1,
      rentSteps: [
        { from: '2026-09-01', rent: '1500.00', dueDay: 1 },
        { from: '2027-06-01', rent: '1650.50', dueDay: 5 },
      ],
    });
    const later = storedRent(steps, d('2027-06-01'));
    expect(later).toMatchObject({ monthlyRent: '1650.50', rentDueDay: 5 });
    expect(readSteps(JSON.parse(JSON.stringify(later.rentSteps)))).toEqual(steps);
    // Before its first day it asks for what it begins with.
    expect(storedRent(steps, d('2026-01-01')).monthlyRent).toBe('1500.00');
    expect(storedRent([steps[1]], d('2027-07-01')).rentSteps).toBeNull();
    for (const nothing of [null, undefined, [], {}, [{ from: '2026-09-01' }]])
      expect(readSteps(nothing)).toBeNull();
  });
});

describe('rent by steps', () => {
  /** What is charged from March on: since when, until when, and how much. */
  const charged = (dueDay: number, from: string, next: number) => {
    const steps = [step('2026-09-01', 1500, dueDay), step(from, 1500, next)];
    const own = lease({ rentDueDay: dueDay, steps });
    return missingRent(own, [], '2027-03', '2027-05').map(
      ({ description, dueDate, amountCents }) => [
        description.replace('l1:', ''),
        iso(dueDate),
        iso(rentMonthOn(own, dueDate).until),
        amountCents / 100,
      ],
    );
  };
  const share = (days: number, all: number) => Math.round((150_000 * days) / all) / 100;

  it('charges the days up to another due day once', () => {
    expect(charged(1, '2027-03-01', 15)).toEqual([
      ['prorated:2027-03-01', '2027-03-01', '2027-03-14', share(14, 28)],
      ['rent:2027-03', '2027-03-15', '2027-04-14', 1500],
      ['rent:2027-04', '2027-04-15', '2027-05-14', 1500],
      ['rent:2027-05', '2027-05-15', '2027-06-14', 1500],
    ]);
    expect(charged(15, '2027-03-15', 1)).toEqual([
      ['prorated:2027-03-15', '2027-03-15', '2027-03-31', share(17, 31)],
      ['rent:2027-04', '2027-04-01', '2027-04-30', 1500],
      ['rent:2027-05', '2027-05-01', '2027-05-31', 1500],
    ]);
    expect(charged(28, '2027-03-28', 1)).toEqual([
      ['prorated:2027-03-28', '2027-03-28', '2027-03-31', share(4, 31)],
      ['rent:2027-04', '2027-04-01', '2027-04-30', 1500],
      ['rent:2027-05', '2027-05-01', '2027-05-31', 1500],
    ]);
    expect(charged(5, '2027-03-05', 6)).toEqual([
      ['prorated:2027-03-05', '2027-03-05', '2027-03-05', share(1, 28)],
      ['rent:2027-03', '2027-03-06', '2027-04-05', 1500],
      ['rent:2027-04', '2027-04-06', '2027-05-05', 1500],
      ['rent:2027-05', '2027-05-06', '2027-06-05', 1500],
    ]);
  });

  it('asks for the rent of each day', () => {
    const steps = [step('2026-09-01', 1500), step('2027-03-01', 1600), step('2027-06-01', 1550)];
    const own = lease({ steps });
    const due = (month: string) => rentDueIn(own, month) / 100;
    expect(['2026-08', '2027-02', '2027-03', '2027-05', '2027-06'].map(due)).toEqual([
      0, 1500, 1600, 1600, 1550,
    ]);
    expect(
      [d('2020-01-01'), d('2027-02-28'), d('2027-03-01')].map((day) => rentOn(own, day)),
    ).toEqual([150_000, 150_000, 160_000]);
    expect(rentChanges(own, d('2027-03-01'))).toEqual([
      { from: d('2027-06-01'), rentCents: 155_000, dueDay: null },
    ]);
    expect(highestRent(own, d('2027-01-10'))).toBe(160_000);
    expect(highestRent(own, d('2027-07-10'))).toBe(155_000);
    // A changed charge counts as what it is by now.
    expect(rentDueIn(own, '2027-03', new Map([['rent:l1:2027-03', 100]]))).toBe(100);
  });

  it('counts both parts of the month in which the due day moves', () => {
    const steps = [step('2026-09-01', 1500), step('2027-03-01', 1500, 15)];
    const own = lease({ steps });
    expect(rentDueIn(own, '2027-03')).toBe(75_000 + 150_000);
    expect(rentDueIn(own, '2027-04')).toBe(150_000);
    // Moved back to the 1st, none is due in a month whose rent was due before.
    const back = lease({
      rentDueDay: 15,
      steps: [step('2026-09-15', 1500, 15), step('2027-03-15', 1500, 1)],
      startDate: d('2026-09-15'),
    });
    expect(dueDateIn(back, '2027-03')).toBeNull();
    expect(rentDueIn(back, '2027-03')).toBe(Math.round((150_000 * 17) / 31));
  });

  it('moves the first day that is charged along with the due day', () => {
    const own = { startDate: d('2026-09-01'), rentDueDay: 1, steps: null };
    const on = (dueDay: number, day: string, steps: RentStep[] | null = null) =>
      iso(movedAlong({ ...own, rentDueDay: dueDay, steps }, d(day)));
    expect(on(5, '2027-01-01')).toBe('2027-01-05');
    expect(on(1, '2027-01-05')).toBe('2027-01-01');
    expect(on(5, '2026-09-01')).toBe('2026-09-01');
    expect(on(5, '2027-01-05')).toBe('2027-01-05');
    const steps = [step('2026-09-01', 1500), step('2027-01-01', 1500, 5)];
    expect(on(5, '2027-01-01', steps)).toBe('2027-01-01');
    expect(on(5, '2026-12-01', steps)).toBe('2026-12-01');
  });

  it('offers the months it has charged, and those of the next year', () => {
    const now = d('2027-03-10');
    const days = changeDays(lease(), d('2027-01-01'), now).map(iso);
    expect([days[0], days.at(-1), days.length]).toEqual(['2027-01-01', '2028-03-01', 15]);
    // From its first day on is "all along".
    expect(changeDays(lease(), d('2026-09-01'), d('2026-10-10')).map(iso)[0]).toBe('2026-10-01');
    expect(changeDays(lease(), null, now).map(iso)[0]).toBe('2027-03-01');
    // No month of a lease that is over by then.
    const short = lease({ endDate: d('2027-05-20') });
    expect(changeDays(short, d('2027-03-01'), now).map(iso)).toEqual([
      '2027-03-01',
      '2027-04-01',
      '2027-05-01',
    ]);
    const next = changeDays(lease({ startDate: d('2028-02-10') }), null, now).map(iso);
    expect([next[0], next.at(-1)]).toEqual(['2028-03-01', '2029-02-01']);
    const turned = lease({ steps: [step('2026-09-01', 1500), step('2027-04-01', 1500, 15)] });
    expect(changeDays(turned, d('2027-03-01'), now).map(iso).slice(0, 4)).toEqual([
      '2027-03-01',
      '2027-04-01',
      '2027-04-15',
      '2027-05-15',
    ]);
  });

  it('means the next month that nobody was charged for, most of the time', () => {
    const now = d('2027-03-10');
    const rent = (day: string, description = `rent:l1:${day}`): LedgerCharge => ({
      ...{ leaseId: 'l1', kind: 'RENT', amountCents: 150_000 },
      ...{ dueDate: d(day), description },
    });
    const usual = (charges: LedgerCharge[], change: Partial<RentSchedule> = {}, today = now) => {
      const chosen = daysToChoose(lease(change), charges, today).usual;
      return chosen && iso(chosen);
    };
    const charged = [rent('2027-03-01'), rent('2027-02-01')];
    expect(usual(charged)).toBe('2027-04-01');
    expect(daysToChoose(lease(), charged, now).days.map(iso)[0]).toBe('2027-02-01');
    // April was charged ahead. Something that somebody typed in is no month of rent.
    expect(usual([...charged, rent('2027-04-01')])).toBe('2027-05-01');
    expect(usual([...charged, rent('2027-06-01', 'Parking')])).toBe('2027-04-01');
    // Due today, and not charged yet: that counts as begun.
    expect(usual([], {}, d('2027-04-01'))).toBe('2027-05-01');
    // One that has not begun says it all along, and the last month of one is still a month.
    expect(usual([], { startDate: d('2027-05-01') })).toBeNull();
    expect(usual(charged, { endDate: d('2027-03-31') })).toBe('2027-03-01');
    expect(usual([], { startDate: d('2027-03-02'), endDate: d('2027-03-31') })).toBeNull();
  });

  it('is announced while the lease runs by then', () => {
    const now = d('2027-03-10');
    const planned = lease({
      steps: [
        step('2026-09-01', 1500),
        step('2027-03-01', 1550),
        step('2027-05-01', 1600),
        step('2027-07-01', 1600, 15),
        step('2027-09-15', 1700, 20),
      ],
    });
    const says = (terms: RentSchedule) =>
      comingRent(terms, now).map((change) => [iso(change.from), changeText(change)]);
    expect(says(planned)).toEqual([
      ['2027-05-01', '$1,600'],
      ['2027-07-01', 'due on the 15th'],
      ['2027-09-15', '$1,700, due on the 20th'],
    ]);
    expect(says({ ...planned, endDate: d('2027-06-30') })).toEqual([['2027-05-01', '$1,600']]);
    expect(says({ ...planned, status: 'ENDED', endDate: d('2027-03-31') })).toEqual([]);
    expect(says(lease())).toEqual([]);
  });

  it('is what the lease asks for today, or did in the end', () => {
    const steps = [step('2026-09-01', 1500), step('2027-04-01', 1600, 5)];
    const says = (day: string, change: Partial<RentSchedule> = {}) => {
      const { rentCents, dueDay } = rentToday(lease({ steps, ...change }), d(day));
      return [rentCents / 100, dueDay];
    };
    expect(says('2027-03-31')).toEqual([1500, 1]);
    expect(says('2027-04-01')).toEqual([1600, 5]);
    // Before it begins, it is what they will pay first.
    expect(says('2026-08-01')).toEqual([1500, 1]);
    // It was over before the other rent began.
    expect(says('2027-06-01', { endDate: d('2027-03-31') })).toEqual([1500, 1]);
    expect(says('2027-06-01', { endDate: d('2027-04-30') })).toEqual([1600, 5]);
    expect(says('2027-06-01', { nextStart: d('2027-04-01'), endDate: d('2027-03-31') })).toEqual([
      1500, 1,
    ]);
  });
});

/** The same numbers every time. */
function* numbers(seed: number): Generator<(below: number) => number> {
  let state = seed;
  while (true)
    yield (below) => {
      state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
      return Math.floor((state / 2_147_483_648) * below);
    };
}

describe('every day of a lease', () => {
  it('is charged once, whatever is changed, and by what counts on it', () => {
    const [below] = [numbers(20_270_310).next().value as (below: number) => number];
    for (let round = 0; round < 400; round++) {
      const startDate = new Date(Date.UTC(2026, below(12), 1 + below(28)));
      const dueDay = 1 + below(28);
      const endDate = dayBefore(new Date(Date.UTC(2028, below(12), 1 + below(28))));
      let own = lease({ startDate, endDate, rentDueDay: dueDay });
      const about = [`start ${iso(startDate)} due ${dueDay} end ${iso(endDate)}`];
      for (let change = below(5); change > 0; change--) {
        const today = new Date(Date.UTC(2026, below(30), 1 + below(28)));
        const days = changeDays(own, startDate, today);
        const from = below(5) && days.length ? days[below(days.length)] : null;
        const update: RentUpdate = {
          from,
          ...(below(2) && { rentCents: 100_000 + below(900) * 100 }),
          ...(below(2) && { dueDay: 1 + below(28) }),
        };
        const steps = withRent(own, update, today);
        about.push(`${iso(today)}: ${JSON.stringify(update)} → ${JSON.stringify(said(steps))}`);
        own = { ...own, steps: steps.length > 1 ? steps : null };
        if (steps.length === 1)
          own = { ...own, monthlyRentCents: steps[0].rentCents, rentDueDay: steps[0].dueDay };
        // Each of them begins with a month of rent.
        for (const [index, { from }] of steps.entries())
          if (index)
            expect(
              iso(rentMonthOn({ steps: steps.slice(0, index) }, from).from),
              about.join('\n'),
            ).toBe(iso(from));
      }
      const first = missingFirstRent(own, []);
      const rent = [
        ...(first ? [first] : []),
        ...missingRent(own, [], monthKey(startDate), addMonths(monthKey(endDate), 1)),
      ].filter(
        ({ description }, index, all) =>
          all.findIndex((other) => other.description === description) === index,
      );
      let day = rentStartsOn(own);
      expect(iso(day), about.join('\n')).toBe(iso(startDate));
      for (const { dueDate, coversThrough, amountCents } of rent) {
        expect(iso(dueDate), about.join('\n')).toBe(iso(day));
        const until = coversThrough ?? rentMonthOn(own, dueDate).until;
        expect(amountCents, about.join('\n')).toBe(priceOf(own, dueDate, until));
        // Of a month that is cut, each day costs what it does in the whole of it.
        expect(amountCents).toBe(
          rentForDays(rentOn(own, dueDate), dueDate, until, dueDayOf(own, dueDate)),
        );
        day = dayAfter(until);
      }
      expect(iso(day), about.join('\n')).toBe(iso(dayAfter(endDate)));
    }
  });
});

const dueDayOf = ({ steps, rentDueDay = 1 }: RentSchedule, day: Date) =>
  steps?.findLast(({ from }) => from <= day)?.dueDay ?? steps?.[0].dueDay ?? rentDueDay;
