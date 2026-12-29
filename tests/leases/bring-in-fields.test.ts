import { describe, expect, it } from 'vitest';
import {
  dueSince,
  nextRentDay,
  parsePastLease,
  parseSignedLease,
  readPastDay,
  rentDays,
} from '@/lib/leases/bring-in-fields';
import { planRentCharges, type RentSchedule } from '@/lib/ledger';
import { missingFirstRent } from '@/lib/ledger/lease-setup';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const iso = (dates: Date[]) => dates.map((date) => date.toISOString().slice(0, 10));
const today = d('2026-12-22');
const now = new Date('2026-12-22T15:00:00.000Z');

const filled = {
  name: ['Alex Rivera'],
  email: ['Alex@Example.test '],
  phone: ['(512) 555-0142'],
  monthlyRent: ['1,850'],
  rentDueDay: ['1'],
  startDate: ['2025-09-01'],
  endDate: ['2027-08-31'],
  chargedFrom: ['2027-01-01'],
  deposit: ['1500'],
  depositPaid: ['on'],
  lateFee: ['75'],
  graceDays: ['5'],
};
function parse(
  change: Partial<Record<keyof typeof filled | 'monthly' | 'goesOn' | 'tenant', string[]>> = {},
) {
  const form = new FormData();
  for (const [name, values] of Object.entries({ ...filled, ...change }))
    for (const value of values ?? []) form.append(name, value);
  return parseSignedLease(form, now);
}
const problems = (change: Parameters<typeof parse>[0]) => {
  const parsed = parse(change);
  return parsed.ok ? {} : parsed.problems;
};
const data = (change: Parameters<typeof parse>[0] = {}) => {
  const parsed = parse(change);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  return parsed.data;
};

describe('the days rent can be charged from', () => {
  it('are at most a year of due days, up to the next one', () => {
    const days = iso(rentDays(d('2024-03-15'), 1, today));
    expect(days).toHaveLength(14);
    expect([days[0], days.at(-1)]).toEqual(['2025-12-01', '2027-01-01']);
    expect(iso(rentDays(d('2026-10-01'), 1, today))).toEqual([
      '2026-10-01',
      '2026-11-01',
      '2026-12-01',
      '2027-01-01',
    ]);
  });

  it('begin with the first days of a lease that started partway through a month', () => {
    expect(iso(rentDays(d('2026-11-10'), 1, today))).toEqual([
      '2026-11-10',
      '2026-12-01',
      '2027-01-01',
    ]);
    expect(iso(rentDays(d('2026-12-03'), 15, today))).toEqual([
      '2026-12-03',
      '2026-12-15',
      '2027-01-15',
    ]);
    expect(iso(rentDays(d('2026-12-20'), 15, today))).toEqual(['2026-12-20', '2027-01-15']);
  });

  it('offer what comes next', () => {
    const next = (start: string, due: number, day = today) =>
      nextRentDay(rentDays(d(start), due, day), day)
        ?.toISOString()
        .slice(0, 10);
    expect(next('2026-10-01', 1)).toBe('2027-01-01');
    expect(next('2026-10-01', 28)).toBe('2026-12-28');
    // Due today, or beginning today.
    expect(next('2026-10-01', 22)).toBe('2026-12-22');
    expect(next('2026-12-22', 1)).toBe('2026-12-22');
    expect(next('2026-10-01', 1, d('2026-12-01'))).toBe('2026-12-01');
  });

  it('say what is due by then, which is what the ledger charges', () => {
    const lease: RentSchedule = {
      id: 'L1',
      startDate: d('2026-10-01'),
      endDate: d('2027-09-30'),
      monthlyRentCents: 185_000,
      lateFeeCents: 0,
      graceDays: 5,
      steps: null,
      extras: [],
      status: 'ACTIVE',
      term: 'FIXED',
      nextStart: null,
    };
    const said = (over: Partial<RentSchedule> = {}) => {
      const one = { ...lease, ...over };
      const { startDate, rentDueDay = 1, term, monthlyRentCents: rentCents } = one;
      const days = rentDays(startDate, rentDueDay, today);
      const lastDay = term === 'FIXED' ? one.endDate : null;
      const due = dueSince(days, { rentCents, rentDueDay, lastDay }, today);
      const charged = days.map((chargedFrom) => {
        // The first days of a lease are charged as it is saved, everything else after that.
        const first = chargedFrom > startDate ? null : missingFirstRent(one, []);
        const start = first ? [first] : [];
        return [...start, ...planRentCharges({ ...one, chargedFrom }, start, [], today)]
          .filter(({ dueDate }) => dueDate <= today)
          .reduce((sum, { amountCents }) => sum + amountCents, 0);
      });
      expect(due).toEqual(charged);
      return due;
    };
    expect(said()).toEqual([555_000, 370_000, 185_000, 0]);
    // 21 of the 30 days of November, and the month begins on the 15th.
    expect(said({ startDate: d('2026-11-10') })).toEqual([314_500, 185_000, 0]);
    said({ startDate: d('2026-12-03'), rentDueDay: 15 });
    said({ startDate: d('2024-02-29'), rentDueDay: 28 });
    // It goes on after its end date, or is over with it.
    said({ endDate: d('2026-11-14'), term: 'FIXED_THEN_MONTHLY' });
    said({ endDate: d('2027-01-10'), rentDueDay: 5 });
    said({ endDate: d('2026-12-31'), startDate: d('2026-01-01') });
  });

  it('are none before a lease starts', () => {
    expect(rentDays(d('2027-01-01'), 1, today)).toEqual([]);
    expect(nextRentDay([], today)).toBeNull();
  });
});

describe('a signed lease as it is typed in', () => {
  it('is read', () => {
    expect(data()).toEqual({
      known: [],
      tenants: [{ name: 'Alex Rivera', email: 'alex@example.test', phone: '(512) 555-0142' }],
      startDate: d('2025-09-01'),
      endDate: d('2027-08-31'),
      term: 'FIXED',
      monthlyRent: '1850.00',
      rentDueDay: 1,
      chargedFrom: d('2027-01-01'),
      deposit: '1500.00',
      depositPaid: true,
      lateFee: '75.00',
      graceDays: 5,
    });
  });

  it('takes no deposit and no late fee', () => {
    expect(data({ deposit: [''], depositPaid: [], lateFee: [''], graceDays: [''] })).toMatchObject({
      deposit: '0.00',
      depositPaid: false,
      lateFee: '0.00',
      graceDays: 0,
    });
  });

  it('leaves out rows nobody filled in, and says which one is wrong', () => {
    expect(
      data({ name: ['Alex', '', 'Sam'], email: ['', '', ''], phone: ['', '', ''] }).tenants,
    ).toEqual([
      { name: 'Alex', email: null, phone: null },
      { name: 'Sam', email: null, phone: null },
    ]);
    expect(
      problems({
        name: ['Alex', '', 'Sam'],
        email: ['a@example.test', 'kim@example.test', 'A@example.test'],
        phone: ['12', '', ''],
      }),
    ).toEqual({
      phone0: 'Enter a valid phone number.',
      name1: 'Enter a name.',
      email2: 'Alex has this email.',
    });
    expect(problems({ name: [''], email: [''], phone: [''] })).toEqual({ name0: 'Enter a name.' });
  });

  it('takes tenants who are here already, and then nobody else has to be typed in', () => {
    const nobody = { name: [''], email: [''], phone: [''] };
    expect(data({ tenant: ['one', 'two', 'one', ''], ...nobody })).toMatchObject({
      known: ['one', 'two'],
      tenants: [],
    });
    expect(data({ tenant: ['one'], name: [], email: [], phone: [] }).tenants).toEqual([]);
    expect(data({ tenant: ['one'] }).tenants).toHaveLength(1);
    expect(problems({ tenant: ['one'], name: [''], email: ['kim@example.test'] })).toEqual({
      name0: 'Enter a name.',
    });
  });

  it('runs from month to month, or goes on after its last day', () => {
    // The first month closes on its last day.
    expect(data({ monthly: ['on'], endDate: [] })).toMatchObject({
      term: 'MONTHLY',
      endDate: d('2025-09-30'),
    });
    expect(data({ goesOn: ['on'] }).term).toBe('FIXED_THEN_MONTHLY');
    // Its last day has gone by and they are still there.
    expect(data({ endDate: ['2026-08-31'] }).term).toBe('FIXED_THEN_MONTHLY');
    expect(data({ endDate: ['2026-12-22'] }).term).toBe('FIXED');
  });

  it('charges rent from the next due day where nothing was chosen', () => {
    expect(data({ chargedFrom: [] }).chargedFrom).toEqual(d('2027-01-01'));
    expect(data({ rentDueDay: ['28'], chargedFrom: [] }).chargedFrom).toEqual(d('2026-12-28'));
    const future = { startDate: ['2027-02-01'], endDate: ['2028-01-31'] };
    expect(data({ ...future, chargedFrom: [] }).chargedFrom).toBeNull();
    expect(data(future).chargedFrom).toBeNull();
    expect(problems({ chargedFrom: ['2026-12-05'] })).toEqual({ chargedFrom: 'Choose a day.' });
    expect(problems({ chargedFrom: ['2025-11-01'] })).toEqual({ chargedFrom: 'Choose a day.' });
    // Rent can be paid ahead under the lease before, and then this one goes on from there.
    expect(data({ chargedFrom: ['2027-04-01'] }).chargedFrom).toEqual(d('2027-04-01'));
    expect(problems({ chargedFrom: ['2028-06-01'] })).toEqual({ chargedFrom: 'Choose a day.' });
  });

  it('says what is missing or wrong', () => {
    expect(
      problems({
        monthlyRent: ['0'],
        rentDueDay: ['31'],
        startDate: [''],
        endDate: [''],
        deposit: ['much'],
        lateFee: ['-1'],
        graceDays: ['40'],
      }),
    ).toEqual({
      monthlyRent: 'Enter the rent.',
      rentDueDay: 'Choose a day.',
      startDate: 'Enter the first day.',
      endDate: 'Enter the last day.',
      deposit: 'Enter an amount.',
      lateFee: 'Enter an amount.',
      graceDays: 'Enter 0 to 31 days.',
    });
    expect(problems({ endDate: ['2025-08-31'] })).toEqual({ endDate: 'This is before it starts.' });
    expect(problems({ startDate: ['0025-09-01'] })).toEqual({
      startDate: 'Enter the first day.',
    });
  });
});

describe('a lease that is over', () => {
  const over = {
    name: 'Kim Cole',
    startDate: '2024-07-01',
    endDate: '2025-06-30',
    monthlyRent: '1,700',
  };
  const past = (change: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [name, value] of Object.entries({ ...over, ...change })) form.append(name, value);
    return parsePastLease(form, now);
  };

  it('needs who, when and the rent', () => {
    expect(past()).toEqual({
      ok: true,
      data: {
        known: [],
        tenants: [{ name: 'Kim Cole', email: null, phone: null }],
        startDate: d('2024-07-01'),
        endDate: d('2025-06-30'),
        leftOn: null,
        monthlyRent: '1700.00',
      },
    });
    expect(past({ leftOn: '2025-09-15' })).toMatchObject({ data: { leftOn: d('2025-09-15') } });
    expect(past({ name: '', startDate: '', endDate: '', monthlyRent: '' })).toEqual({
      ok: false,
      problems: {
        name0: 'Enter a name.',
        startDate: 'Enter the first day.',
        endDate: 'Enter the last day.',
        monthlyRent: 'Enter the rent.',
      },
    });
  });

  it('can’t end before it began, or go on', () => {
    const wrong = (change: Record<string, string>) => {
      const parsed = past(change);
      return parsed.ok ? {} : parsed.problems;
    };
    expect(wrong({ endDate: '2024-06-30' })).toEqual({ endDate: 'This is before it starts.' });
    expect(wrong({ leftOn: '2024-06-30' })).toEqual({ leftOn: 'This is before it starts.' });
    expect(wrong({ leftOn: '2027-01-15' })).toEqual({ leftOn: 'This date is in the future.' });
    // Its last day is still to come: they left before that.
    expect(wrong({ endDate: '2027-06-30' })).toEqual({ leftOn: 'Enter the day they left.' });
    expect(past({ endDate: '2027-06-30', leftOn: '2026-11-30' }).ok).toBe(true);
  });

  it('takes a day that has begun somewhere already', () => {
    expect(readPastDay('', now)).toEqual({ day: null });
    expect(readPastDay('2026-12-23', now)).toEqual({ day: d('2026-12-23') });
    expect(readPastDay('2026-12-24', now).problem).toBe('This date is in the future.');
    expect(readPastDay('0202-01-01', now).problem).toBe('Enter a day.');
  });
});
