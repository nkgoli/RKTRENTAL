import { describe, expect, it } from 'vitest';
import { coerceDraft, settle } from '@/lib/lease-create/draft-model';
import { leaseSummary, money } from '@/lib/lease-create/lease-summary';
import { emptyDraft, type WizardDraft } from '@/lib/lease-create/types';
import { scheduleOf, validateRentAndDeposit } from '@/lib/lease-create/validation';
import {
  addMonths,
  dayBefore,
  missingRent,
  monthKey,
  rentParts,
  type RentExtra,
} from '@/lib/ledger/core';
import { monthsToChoose } from '@/lib/ledger/extras';
import { missingFirstRent } from '@/lib/ledger/lease-setup';

const extra = (over: Partial<RentExtra> = {}): RentExtra => ({
  ...{ id: 'parking', name: 'Parking', cents: 5_000, from: null, until: null },
  ...over,
});
const off = (over: Partial<RentExtra> = {}) =>
  extra({ id: 'off', name: 'Move-in special', cents: -20_000, ...over });
/** A year at $1,500 from March 1, 2027, due on the 1st. */
const draft = (over: Partial<WizardDraft> = {}): WizardDraft =>
  settle(emptyDraft({ startDate: '2027-03-01', monthlyRent: '1500', deposit: '1500', ...over }));
const table = (over: Partial<WizardDraft>) =>
  leaseSummary(draft(over)).charges.map(
    ({ label, when, amount }) => `${label} | ${when} | ${amount}`,
  );
/** Only what comes with the rent. */
const rows = (over: Partial<WizardDraft>) =>
  table(over).filter((row) => /^(Parking|Move-in special) /.test(row));

describe('what a lease says is charged with its rent', () => {
  it('is each of them once, with the days it is for', () => {
    const months = { from: '2027-05', until: '2027-08' };
    expect(rows({ extras: [extra()] })).toEqual(['Parking | 1st of each month | $50.00']);
    expect(rows({ extras: [extra()], rentDueDay: 15, startDate: '2027-03-15' })).toEqual([
      'Parking | 15th of each month | $50.00',
    ]);
    expect(rows({ extras: [extra({ from: '2027-05' })] })).toEqual([
      'Parking | Each month from May 1, 2027 | $50.00',
    ]);
    expect(rows({ extras: [extra({ until: '2027-08' })] })).toEqual([
      'Parking | Each month until August 31, 2027 | $50.00',
    ]);
    expect(rows({ extras: [extra(months)] })).toEqual([
      'Parking | Each month from May 1, 2027 to August 31, 2027 | $50.00',
    ]);
    // Its months are those that rent is for, whatever day it is due on.
    expect(rows({ extras: [extra(months)], rentDueDay: 15, startDate: '2027-03-15' })).toEqual([
      'Parking | Each month from May 15, 2027 to September 14, 2027 | $50.00',
    ]);
  });

  it('is for one month with its first and its last day', () => {
    expect(rows({ extras: [off({ until: '2027-03' })] })).toEqual([
      'Move-in special | March 1, 2027 to March 31, 2027 | -$200.00',
    ]);
    expect(rows({ extras: [off({ from: '2027-05', until: '2027-05' })] })).toEqual([
      'Move-in special | May 1, 2027 to May 31, 2027 | -$200.00',
    ]);
  });

  it('stands under the rent, which stays what it is, and is in what is due at first', () => {
    expect(table({ extras: [extra(), off({ until: '2027-03' })] })).toEqual([
      'Rent | 1st of each month | $1,500.00',
      'Parking | 1st of each month | $50.00',
      'Move-in special | March 1, 2027 to March 31, 2027 | -$200.00',
      'March rent, parking, and move-in special | March 1, 2027 | $1,350.00',
      'Security deposit | March 1, 2027 | $1,500.00',
      'Due at move-in | March 1, 2027 | $2,850.00',
      'Late fee | After 5 days | $75.00',
    ]);
    // What begins later isn't in it.
    expect(table({ extras: [extra({ from: '2027-04' })] })).toContain(
      'March rent | March 1, 2027 | $1,500.00',
    );
    expect(table({ extras: [extra()], startDate: '2027-03-15' })).toContain(
      'Prorated rent and parking · March | March 15, 2027 | $850.00',
    );
  });

  it('is by the day in a month that isn’t whole', () => {
    // Three of the 31 days of December.
    const first = [off({ until: '2026-12' })];
    expect(rows({ startDate: '2026-12-29', extras: first })).toEqual([
      'Move-in special | December 29, 2026 to December 31, 2026 | -$19.35',
    ]);
    const last = [off({ from: '2027-08', until: '2027-08' })];
    const until = { endOption: 'custom', customEndDate: '2027-08-10', extras: last } as const;
    expect(rows({ ...until, prorateLastMonth: true })).toEqual([
      'Move-in special | August 1, 2027 to August 10, 2027 | -$64.52',
    ]);
    // All of that month is owed here, and there it goes on to its end.
    expect(rows({ ...until, prorateLastMonth: false })).toEqual([
      'Move-in special | August 1, 2027 to August 10, 2027 | -$200.00',
    ]);
    expect(rows({ ...until, prorateLastMonth: true, options: ['auto-renew'] })).toEqual([
      'Move-in special | August 1, 2027 to August 31, 2027 | -$200.00',
    ]);
  });

  it('says on which day it is due until it is known when the lease starts', () => {
    const extras = [extra({ from: '2027-05' }), off({ until: '2027-03' })];
    expect(rows({ startDate: '', extras })).toEqual([
      'Parking | 1st of each month | $50.00',
      'Move-in special | 1st of each month | -$200.00',
    ]);
  });

  it('leaves out what was over before the lease starts', () => {
    expect(rows({ extras: [extra({ until: '2027-02' })] })).toEqual([]);
  });

  /** Every kind of lease, with something for each of its months alone. */
  const starts = ['2027-03-01', '2027-03-10', '2027-03-15', '2027-03-30'];
  const ends = [
    { endOption: 'fixed' },
    { endOption: 'custom', customEndDate: '2027-08-20' },
    { endOption: 'custom', customEndDate: '2027-08-31' },
    { endOption: 'custom', customEndDate: '2027-04-05' },
    { endOption: 'custom', customEndDate: '2027-08-20', options: ['auto-renew'] },
    { endOption: 'month-to-month' },
  ] as Partial<WizardDraft>[];
  const every = starts.flatMap((startDate) =>
    ends.flatMap((end) =>
      [1, 15].flatMap((rentDueDay) =>
        [true, false].flatMap((prorateFirstMonth) =>
          [true, false].map((prorateLastMonth) => ({
            ...end,
            ...{ startDate, rentDueDay, prorateFirstMonth, prorateLastMonth },
          })),
        ),
      ),
    ),
  );
  const choices = (over: Partial<WizardDraft>) => {
    const lease = scheduleOf(draft(over))!;
    return monthsToChoose(lease, [], dayBefore(lease.startDate));
  };
  const leases = every.filter((over) => choices(over).months.length);
  /** Everything that the ledger charges for one, or takes off for it. */
  const charged = (over: Partial<WizardDraft>) => {
    const lease = { ...scheduleOf(draft(over))!, id: 'L1' };
    const start = monthKey(lease.startDate);
    const first = missingFirstRent(lease, []);
    const have = first ? [first] : [];
    return [...have, ...missingRent(lease, have, start, addMonths(start, 30))]
      .flatMap((charge) => rentParts(lease, charge))
      .filter(({ name }) => name !== null)
      .reduce((sum, { cents }) => sum + cents, 0);
  };

  it('comes to what the ledger charges for it, whatever the lease', () => {
    let seen = 0;
    for (const over of leases) {
      for (const { month } of choices(over).months) {
        const one = { ...over, extras: [off({ from: month, until: month })] };
        const cents = charged(one);
        expect(cents, JSON.stringify([over, month])).toBeLessThan(0);
        expect(rows(one).join(), JSON.stringify([over, month])).toContain(`| -${money(-cents)}`);
        seen += 1;
      }
    }
    expect(seen).toBeGreaterThan(1_000);
  });

  it('offers no month that the lease doesn’t charge', () => {
    // A few days without a day that rent is due on, where those before it are free.
    const free = every.filter((over) => !leases.includes(over));
    expect(free.length).toBeGreaterThan(0);
    for (const over of free) expect(charged({ ...over, extras: [off()] })).toBe(0);
  });

  it('means one that is whole for a discount, so that it is as much as it says', () => {
    for (const over of leases) {
      const { months, whole } = choices(over);
      const month = whole ?? months[0].month;
      const cents = charged({ ...over, extras: [off({ from: month, until: month })] });
      const isShort = over.customEndDate === '2027-04-05';
      if (!isShort) expect(cents, JSON.stringify(over)).toBe(-20_000);
    }
  });
});

describe('what is wrong with what is charged with the rent', () => {
  const problem = (over: Partial<WizardDraft>) => validateRentAndDeposit(draft(over)).extras;
  const custom = { endOption: 'custom', customEndDate: '2027-08-31' } as const;

  it('is nothing most of the time', () => {
    expect(problem({})).toBeUndefined();
    const extras = [extra(), off({ until: '2027-03' })];
    expect(problem({ extras })).toBeUndefined();
    expect(problem({ ...custom, extras: [extra({ from: '2027-08' })] })).toBeUndefined();
    // Nobody can say yet.
    const early = [extra({ until: '2020-01' })];
    expect(problem({ startDate: '', extras: early })).toBeUndefined();
    expect(problem({ monthlyRent: '', extras: early })).toBeUndefined();
    expect(problem({ rentDueDay: 40, extras: early })).toBeUndefined();
  });

  it('is that it is over before anybody is charged', () => {
    const early = 'Parking ends before the first month of rent.';
    expect(problem({ extras: [extra({ until: '2027-02' })] })).toBe(early);
    const until = { startDate: '2027-03-15', extras: [extra({ until: '2027-03' })] };
    expect(problem(until)).toBeUndefined();
    // Those days are free there.
    expect(problem({ ...until, prorateFirstMonth: false })).toBe(early);
  });

  it('is that it begins once the lease is over, unless that goes on', () => {
    const extras = [extra({ from: '2027-09' })];
    expect(problem({ ...custom, extras })).toBe('Parking starts after the lease ends.');
    expect(problem({ ...custom, options: ['auto-renew'], extras })).toBeUndefined();
    expect(problem({ endOption: 'month-to-month', extras })).toBeUndefined();
  });

  it('is that more is taken off than there is', () => {
    const most = off({ cents: -150_000 });
    expect(problem({ extras: [most] })).toBeUndefined();
    expect(problem({ extras: [most, off({ id: 'more', cents: -1 })] })).toBe(
      'More is taken off than the rent.',
    );
    expect(
      problem({ extras: [most, extra(), off({ id: 'more', cents: -5_000 })] }),
    ).toBeUndefined();
  });
});

describe('a lease as its draft has it so far', () => {
  it('is known once there is a day to begin on', () => {
    expect(scheduleOf(draft({ startDate: '' }))).toBeNull();
    expect(scheduleOf(draft({ startDate: 'soon' }))).toBeNull();
    expect(scheduleOf(draft({ rentDueDay: 0 }))).toBeNull();
    expect(scheduleOf(draft())).toMatchObject({
      startDate: new Date('2027-03-01'),
      endDate: new Date('2028-02-29'),
      ...{ term: 'FIXED', monthlyRentCents: 150_000, rentDueDay: 1, extras: [] },
      ...{ prorateFirstMonth: true, prorateLastMonth: true, status: 'ACTIVE' },
    });
  });

  it('goes on until its end is known', () => {
    const open = {
      startDate: new Date('2027-03-01'),
      endDate: new Date('2027-03-01'),
      term: 'MONTHLY',
    };
    expect(scheduleOf(draft({ endOption: 'custom', customEndDate: '' }))).toMatchObject(open);
    expect(scheduleOf(draft({ endOption: 'custom', customEndDate: '2027-01-01' }))).toMatchObject(
      open,
    );
  });

  it('has no rent yet where none is typed', () => {
    expect(scheduleOf(draft({ monthlyRent: 'a lot' }))!.monthlyRentCents).toBe(0);
  });

  it('keeps what is charged with the rent when it is saved and read again', () => {
    const extras = [extra(), off({ from: '2027-03', until: '2027-04' })];
    const saved = JSON.parse(JSON.stringify(draft({ extras })));
    expect(coerceDraft(saved).extras).toEqual(extras);
    // One from before there were any has none.
    delete saved.extras;
    expect(coerceDraft(saved).extras).toEqual([]);
  });
});
