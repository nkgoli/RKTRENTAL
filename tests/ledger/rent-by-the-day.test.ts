import { describe, expect, it } from 'vitest';
import {
  addMonths,
  countDays,
  dayBefore,
  missingRent,
  monthKey,
  owedCharges,
  planRentCharges,
  rentDueDate,
  rentDueIn,
  rentForDays,
  rentFrom,
  rentMonth,
  rentStartsOn,
  rentToChange,
  type LedgerCharge,
  type LedgerPayment,
  type RentSchedule,
} from '@/lib/ledger/core';
import { planSetupCharges } from '@/lib/ledger/lease-setup';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const iso = (date: Date) => date.toISOString().slice(0, 10);
const later = (date: Date, days: number) => new Date(date.getTime() + days * 86_400_000);
const cents = (charges: { amountCents: number }[]) =>
  charges.reduce((sum, { amountCents }) => sum + amountCents, 0);
const without = <T extends object, K extends keyof T>(value: T, key: K) =>
  Object.fromEntries(Object.entries(value).filter(([name]) => name !== key)) as Omit<T, K>;

const RENT = 150_000;
/** One year at $1,500 that ends in the middle of January. */
const lease: RentSchedule = {
  id: 'L',
  startDate: day('2026-01-16'),
  endDate: day('2027-01-15'),
  monthlyRentCents: RENT,
  lateFeeCents: 0,
  graceDays: 5,
  rentDueDay: 1,
  steps: null,
  extras: [],
  status: 'ACTIVE',
  term: 'FIXED',
  nextStart: null,
};
const goesOn = { term: 'FIXED_THEN_MONTHLY' as const, endDate: day('2026-10-31') };
const pay = (amountCents: number, status: LedgerPayment['status'] = 'SUCCEEDED') => ({
  leaseId: 'L',
  amountCents,
  status,
  paidAt: day('2026-12-01'),
});

/** All rent of a lease in its first months or in the last ones, with the days before it is first due. */
function rentOf(terms: RentSchedule, first: string, last: string, have: LedgerCharge[] = []) {
  const { id: leaseId, startDate, endDate, monthlyRentCents, rentDueDay } = terms;
  const opening = planSetupCharges({
    leaseId,
    startDate,
    endDate,
    fees: {
      monthlyRentCents,
      extras: terms.extras,
      depositCents: 0,
      moveInFeeCents: 0,
      petDepositCents: 0,
      prorateFirstMonth: terms.prorateFirstMonth ?? true,
      rentDueDay,
    },
  }).map((charge): LedgerCharge => ({ leaseId, ...without(charge, 'label') }));
  const own = [...have, ...opening.filter(({ dueDate }) => monthKey(dueDate) >= first)];
  return [...own, ...missingRent(terms, own, first, last)];
}

/** Every day that some charges are for, as often as they are. */
const daysOf = (charges: LedgerCharge[], dueDay?: number) =>
  charges.flatMap(({ dueDate, coversThrough }) => {
    const until = coversThrough ?? rentMonth(dueDate, dueDay).until;
    return Array.from({ length: countDays(dueDate, until) }, (_, days) =>
      iso(later(dueDate, days)),
    );
  });
const daysFrom = (from: Date, until: Date) =>
  Array.from({ length: countDays(from, until) }, (_, days) => iso(later(from, days)));

describe('a month of rent', () => {
  it('runs from one due day to the day before the next', () => {
    const month = (at: string, dueDay?: number) => {
      const { from, until, days } = rentMonth(day(at), dueDay);
      return [iso(from), iso(until), days];
    };
    expect(month('2027-01-31')).toEqual(['2027-01-01', '2027-01-31', 31]);
    expect(month('2027-01-05', 5)).toEqual(['2027-01-05', '2027-02-04', 31]);
    expect(month('2027-01-04', 5)).toEqual(['2026-12-05', '2027-01-04', 31]);
    expect(month('2028-03-27', 28)).toEqual(['2028-02-28', '2028-03-27', 29]);
  });

  it('is never more or less than the rent, however it is divided', () => {
    for (const dueDay of [1, 5, 28])
      for (const at of ['2027-01-28', '2027-02-28', '2028-02-29', '2027-04-28'])
        for (const rent of [RENT, 99_999, 123_457, 1]) {
          const { from, until, days } = rentMonth(day(at), dueDay);
          for (let first = 1; first < days; first += 1) {
            const cut = later(from, first);
            const parts = [
              rentForDays(rent, from, dayBefore(cut), dueDay),
              rentForDays(rent, cut, until, dueDay),
            ];
            expect(parts[0] + parts[1]).toBe(rent);
            expect(Math.abs(parts[0] - (rent * first) / days)).toBeLessThanOrEqual(0.5);
            const again = later(cut, Math.floor((days - first) / 2));
            if (again <= cut) continue;
            const [middle, end] = [
              rentForDays(rent, cut, dayBefore(again), dueDay),
              rentForDays(rent, again, until, dueDay),
            ];
            expect(parts[0] + middle + end).toBe(rent);
          }
        }
  });
});

describe('the last month of a lease', () => {
  it('is for the days it still runs', () => {
    const [january] = planRentCharges(lease, [], [], day('2027-01-05'));
    expect(january).toEqual({
      leaseId: 'L',
      kind: 'RENT',
      amountCents: 72_581,
      dueDate: day('2027-01-01'),
      coversThrough: day('2027-01-15'),
      description: 'rent:L:2027-01',
    });
    expect(planRentCharges(lease, [january], [], day('2027-01-20'))).toEqual([]);
    // Twelve months are twelve rents, whatever day they begin on.
    expect(cents(rentOf(lease, '2026-01', '2027-02'))).toBe(12 * RENT);
  });

  it('is charged in full where the lease says so, or where it is whole', () => {
    const off = { ...lease, prorateLastMonth: false };
    const [january] = planRentCharges(off, [], [], day('2027-01-05'));
    expect(january).toMatchObject({ amountCents: RENT });
    expect(january).not.toHaveProperty('coversThrough');
    // The first month has a switch of its own.
    const [free] = planRentCharges(
      { ...lease, prorateFirstMonth: false },
      [],
      [],
      day('2027-01-05'),
    );
    expect(free.amountCents).toBe(72_581);
    const whole = { ...lease, endDate: day('2027-01-31') };
    const [all] = planRentCharges(whole, [], [], day('2027-01-05'));
    expect(all.amountCents).toBe(RENT);
    expect(all).not.toHaveProperty('coversThrough');
  });

  it('ends with a planned move-out, once the lease goes on from month to month', () => {
    const on = { ...lease, ...goesOn };
    const leaving = { ...on, moveOutDate: day('2027-01-20') };
    expect(rentFrom(on, day('2027-01-01'))).toEqual({ amountCents: RENT });
    expect(rentFrom(leaving, day('2027-01-01'))).toEqual({
      amountCents: 96_774,
      coversThrough: day('2027-01-20'),
    });
    expect(rentFrom(leaving, day('2027-02-01'))).toBeNull();
    // A date before the end of the term doesn't shorten it.
    const early = { ...lease, moveOutDate: day('2027-01-10') };
    expect(rentFrom(early, day('2027-01-01'))?.coversThrough).toEqual(day('2027-01-15'));
  });

  it('is owed in full by somebody who left before the end date', () => {
    const left = (moveOutDate: string, change: Partial<RentSchedule> = {}) =>
      rentFrom(
        { ...lease, status: 'ENDED', moveOutDate: day(moveOutDate), ...change },
        day('2026-10-01'),
      );
    expect(left('2026-10-10')).toEqual({ amountCents: RENT });
    expect(left('2026-10-10', { ...goesOn, endDate: day('2026-09-30') })).toEqual({
      amountCents: 48_387,
      coversThrough: day('2026-10-10'),
    });
  });

  it('gets the rest once, when the lease goes on after all', () => {
    const [half] = planRentCharges(lease, [], [], day('2027-01-05'));
    const kept = { ...lease, term: 'FIXED_THEN_MONTHLY' as const };
    const rest = planRentCharges(kept, [half], [], day('2027-02-10'));
    expect(rest.map(({ description, amountCents }) => [description, amountCents])).toEqual([
      ['prorated:L:2027-01-16', RENT - 72_581],
      ['rent:L:2027-02', RENT],
    ]);
    expect(planRentCharges(kept, [half, ...rest], [], day('2027-02-10'))).toEqual([]);
    // Never more than one rent for a month, whatever a manager has changed since.
    const full = { ...half, amountCents: RENT - 100 };
    expect(cents([full, ...planRentCharges(kept, [full], [], day('2027-01-20'))])).toBe(RENT);
    // Rent that was charged for all of it, as it used to be, stays as it is.
    const old = { ...without(half, 'coversThrough'), amountCents: RENT };
    expect(planRentCharges(kept, [old], [], day('2027-01-20'))).toEqual([]);
    // What begins on a due day is a month of its own, also when that is another day by now.
    const tenth = { ...lease, endDate: day('2027-01-04'), rentDueDay: 10 };
    const [last] = planRentCharges(tenth, [], [], day('2026-12-20'));
    expect(last).toMatchObject({ dueDate: day('2026-12-10'), coversThrough: day('2027-01-04') });
    const fifth = { ...tenth, term: 'FIXED_THEN_MONTHLY' as const, rentDueDay: 5 };
    expect(planRentCharges(fifth, [last], [], day('2027-01-20'))).toMatchObject([
      { description: 'rent:L:2027-01', dueDate: day('2027-01-05'), amountCents: RENT },
    ]);
  });
});

describe('a month that is charged in part already', () => {
  const january = { id: 'c1', leaseId: 'L', kind: 'RENT' as const, dueDate: day('2027-01-10') };
  const tenth = {
    ...january,
    amountCents: rentForDays(RENT, day('2027-01-10'), day('2027-01-31')),
    description: 'prorated:L:2027-01-10',
  };

  it('is charged up to that day, where the lease begins sooner after all', () => {
    const sooner = { ...lease, startDate: day('2027-01-01'), endDate: day('2027-12-31') };
    const rent = missingRent(sooner, [tenth], '2027-01', '2027-02');
    expect(rent).toMatchObject([
      { description: 'rent:L:2027-01', coversThrough: day('2027-01-09') },
      { description: 'rent:L:2027-02', amountCents: RENT },
    ]);
    expect(rent[1].coversThrough).toBeUndefined();
    expect(cents([tenth, rent[0]])).toBe(RENT);
    // With both of them there, nothing is missing.
    expect(missingRent(sooner, [tenth, ...rent], '2027-01', '2027-02')).toEqual([]);
  });

  it('is charged up to its last day where that comes first', () => {
    const short = { ...lease, startDate: day('2027-01-01'), endDate: day('2027-01-05') };
    expect(missingRent(short, [tenth], '2027-01', '2027-01')).toMatchObject([
      { coversThrough: day('2027-01-05') },
    ]);
  });

  it('is charged in full where what is on it is no rent of the lease', () => {
    const sooner = { ...lease, startDate: day('2027-01-01'), endDate: day('2027-12-31') };
    const byHand = { ...tenth, description: 'Parking' };
    expect(missingRent(sooner, [byHand], '2027-01', '2027-01')).toMatchObject([
      { amountCents: RENT },
    ]);
  });
});

describe('two leases that share a month', () => {
  /** A lease through `last` and the one after it, for the same tenants or for others. */
  const pair = (
    last: Date,
    {
      same = true,
      runs = 'FIXED',
      own = true,
      next = true,
      dueDay = 1,
      nextDueDay = undefined as number | undefined,
    } = {},
  ): [RentSchedule, RentSchedule] => {
    const startDate = later(last, 1);
    const terms = { startDate, rentDueDay: nextDueDay ?? dueDay, prorateFirstMonth: next };
    return [
      {
        ...lease,
        rentDueDay: dueDay,
        prorateLastMonth: own,
        startDate: day('2026-03-01'),
        ...(runs === 'FIXED' ? { endDate: last } : goesOn),
        nextStart: startDate,
        nextRent: same ? rentStartsOn({ ...terms, steps: null }) : null,
      },
      { ...lease, ...terms, id: 'N', endDate: day('2027-12-31') },
    ];
  };
  const switches = [true, false];
  const lastDays = Array.from({ length: 31 }, (_, index) => later(day('2027-01-01'), index));

  it('charge the same tenants for every day once, whichever day the next one starts', () => {
    for (const dueDay of [1, 5, 28])
      for (const last of lastDays)
        for (const runs of ['FIXED', 'GOES_ON'])
          for (const own of switches)
            for (const next of switches) {
              const [before, after] = pair(last, { runs, own, next, dueDay });
              const charges = [
                ...rentOf(before, '2026-12', '2027-03').filter(
                  ({ dueDate }) => dueDate >= day('2026-12-01'),
                ),
                ...rentOf(after, '2026-12', '2027-03'),
              ];
              const from = rentDueDate('2026-12', dueDay);
              const until = dayBefore(rentDueDate('2027-04', dueDay));
              expect(daysOf(charges, dueDay).sort()).toEqual(daysFrom(from, until));
              expect(cents(charges)).toBe(4 * RENT);
            }
  });

  it('never charge them for a day twice, also when rent is due on another day from then on', () => {
    for (const last of lastDays)
      for (const next of switches)
        for (const own of switches) {
          const [before, after] = pair(last, { own, next, dueDay: 1, nextDueDay: 15 });
          const days = [
            ...daysOf(rentOf(before, '2026-12', '2027-03')),
            ...daysOf(rentOf(after, '2026-12', '2027-03'), 15),
          ];
          expect(new Set(days).size).toBe(days.length);
          // Only what the next lease leaves out before its first due day is free.
          const free = daysFrom(day('2026-12-01'), day('2027-04-14')).filter(
            (date) => !days.includes(date),
          );
          expect(free.every((date) => !next && date > iso(rentMonth(last).until))).toBe(true);
        }
  });

  it('are each charged by their own terms when somebody else moves in', () => {
    const [before, after] = pair(day('2027-01-15'), { same: false, own: false });
    expect(cents(rentOf(before, '2027-01', '2027-01'))).toBe(RENT);
    expect(cents(rentOf(after, '2027-01', '2027-01'))).toBe(77_419);
    const [byTheDay] = pair(day('2027-01-15'), { same: false, next: false });
    expect(cents(rentOf(byTheDay, '2027-01', '2027-01'))).toBe(72_581);
  });

  it('leave the days between them out, and still charge none twice', () => {
    const [before] = pair(day('2027-01-15'), { own: false });
    const gap = { nextStart: day('2027-01-20'), nextRent: day('2027-01-20') };
    expect(rentFrom({ ...before, ...gap }, day('2027-01-01'))).toEqual({
      amountCents: 72_581,
      coversThrough: day('2027-01-15'),
    });
    const free = { nextStart: day('2027-01-20'), nextRent: day('2027-02-01') };
    expect(rentFrom({ ...before, ...free }, day('2027-01-01'))).toEqual({ amountCents: RENT });
    expect(
      rentFrom({ ...before, ...free, prorateLastMonth: true }, day('2027-01-01'))?.amountCents,
    ).toBe(72_581);
  });

  it('come to the same, whether the month was charged before or after the next one was known', () => {
    for (const last of lastDays)
      for (const runs of ['FIXED', 'GOES_ON'])
        for (const own of switches)
          for (const next of switches) {
            const [before] = pair(last, { runs, own, next });
            const known = rentOf(before, '2026-12', '2027-02');
            const posted = rentOf(
              { ...before, nextStart: null, nextRent: null },
              '2026-12',
              '2027-02',
            );
            const change = rentToChange(before, posted, [], before.nextStart!);
            expect(change.paid).toEqual([]);
            const kept = posted
              .filter((charge) => !change.gone.includes(charge))
              .map((charge) => {
                const cut = change.cut.find((candidate) => candidate.charge === charge);
                return { ...charge, ...(cut && without(cut, 'charge')) };
              });
            const all = [...kept, ...missingRent(before, kept, '2026-12', '2027-02')];
            expect(cents(all)).toBe(cents(known));
            expect(daysOf(all).sort()).toEqual(daysOf(known).sort());
            // The next lease is called off again.
            const alone = { ...before, nextStart: null, nextRent: null };
            const back = [...all, ...missingRent(alone, all, '2026-12', '2027-02')];
            if (runs === 'GOES_ON') expect(cents(back)).toBe(3 * RENT);
            expect(new Set(daysOf(back)).size).toBe(daysOf(back).length);
          }
  });
});

describe('rent that was charged before the end was known', () => {
  const on = { ...lease, ...goesOn };
  const months = rentOf(on, '2026-11', '2027-02').filter(({ dueDate }) => dueDate > goesOn.endDate);
  const leaving = { ...on, moveOutDate: day('2027-01-20') };
  const change = (payments: LedgerPayment[], from?: Date) => {
    const { gone, cut, paid } = rentToChange(leaving, months, payments, from);
    return {
      gone: gone.map(({ description }) => description),
      cut: cut.map(({ charge, amountCents }) => [charge.description, amountCents]),
      paid: paid.map(({ description }) => description),
    };
  };

  it('goes, or is cut to the days that are left', () => {
    expect(change([])).toEqual({
      gone: ['rent:L:2027-02'],
      cut: [['rent:L:2027-01', 96_774]],
      paid: [],
    });
    expect(change([pay(2 * RENT)])).toEqual(change([]));
  });

  it('keeps what somebody has paid on it, or has sent', () => {
    for (const status of ['SUCCEEDED', 'PENDING'] as const) {
      expect(change([pay(2 * RENT + 120_000, status)])).toEqual({
        gone: ['rent:L:2027-02'],
        cut: [['rent:L:2027-01', 120_000]],
        paid: ['rent:L:2027-01'],
      });
      expect(change([pay(3 * RENT + 1, status)])).toEqual({
        gone: [],
        cut: [],
        paid: ['rent:L:2027-01', 'rent:L:2027-02'],
      });
    }
    expect(change([pay(4 * RENT, 'FAILED')])).toEqual(change([]));
  });

  it('is left alone where it ends before the day that counts, or was entered by hand', () => {
    expect(change([], day('2027-02-01'))).toEqual({ gone: ['rent:L:2027-02'], cut: [], paid: [] });
    const byHand = { ...months[2], description: 'Rent for the garage' };
    expect(rentToChange(leaving, [byHand], [])).toEqual({ gone: [], cut: [], paid: [] });
  });

  it('stays where a manager waived it: it is not charged again if they stay after all', () => {
    const waived = months.map((rent) => ({ ...rent, amountCents: 0, originalCents: RENT }));
    expect(rentToChange(leaving, waived, [])).toEqual({ gone: [], cut: [], paid: [] });
    expect(missingRent(on, waived, '2026-12', '2027-02')).toEqual([]);
  });
});

describe('money that was given back at the end', () => {
  const over = {
    ...lease,
    status: 'ENDED' as const,
    ...goesOn,
    moveOutDate: day('2027-01-15'),
  };
  const january = rentOf({ ...lease, ...goesOn }, '2027-01', '2027-01');
  const refund = (amountCents: number) => [
    { ...pay(amountCents, 'REFUNDED'), refundedAt: day('2027-01-18') },
  ];
  const owed = (terms: typeof over, amountCents: number, more: LedgerCharge[] = []) =>
    owedCharges(terms, [...more, ...january], refund(amountCents)).map((charge) => [
      charge.amountCents,
      charge.returnedCents ?? 0,
    ]);

  it('is the deposit first, and then the rent for the days after they left', () => {
    const deposit: LedgerCharge = {
      leaseId: 'L',
      kind: 'DEPOSIT',
      amountCents: 100_000,
      dueDate: day('2026-01-16'),
    };
    expect(owed(over, 77_419)).toEqual([[72_581, 77_419]]);
    expect(owed(over, 90_000)).toEqual([[72_581, 77_419]]);
    expect(owed(over, 120_000, [deposit])).toEqual([
      [0, 100_000],
      [130_000, 20_000],
    ]);
  });

  it('is off the same one of two deposits, in whatever order they are read', () => {
    const deposit = (id: string, description: string, amountCents: number): LedgerCharge => ({
      id,
      leaseId: 'L',
      kind: 'DEPOSIT',
      amountCents,
      dueDate: day('2026-01-16'),
      description,
    });
    const two = [deposit('b', 'Pet deposit', 30_000), deposit('a', 'Security deposit', 100_000)];
    const left = (charges: LedgerCharge[]) =>
      Object.fromEntries(
        owedCharges(over, charges, refund(50_000)).map(({ id, amountCents }) => [id, amountCents]),
      );
    expect(left(two)).toEqual({ b: 0, a: 80_000 });
    expect(left(two.toReversed())).toEqual({ b: 0, a: 80_000 });
  });

  it('is not rent that they owe in full', () => {
    expect(owed({ ...over, endDate: day('2027-06-30') }, 77_419)).toEqual([[RENT, 0]]);
    expect(owed({ ...over, prorateLastMonth: false } as typeof over, 77_419)).toEqual([[RENT, 0]]);
    expect(owed({ ...over, moveOutDate: day('2027-01-31') }, 77_419)).toEqual([[RENT, 0]]);
  });
});

describe('the rent of each month', () => {
  it('is what the lease charges in it', () => {
    let seed = 11;
    const pick = (count: number) => (seed = (seed * 16807) % 2147483647) % count;
    for (let index = 0; index < 400; index += 1) {
      const startDate = later(day('2026-01-01'), pick(400));
      const endDate = later(startDate, 31 + pick(370));
      const nextStart = pick(2) ? later(endDate, 1 + pick(60)) : null;
      const terms: RentSchedule = {
        ...lease,
        startDate,
        endDate,
        nextStart,
        nextRent: nextStart && pick(2) ? nextStart : null,
        rentDueDay: 1 + pick(28),
        prorateFirstMonth: Boolean(pick(2)),
        prorateLastMonth: Boolean(pick(2)),
        term: (['FIXED', 'FIXED_THEN_MONTHLY', 'MONTHLY'] as const)[pick(3)],
        moveOutDate: pick(3) ? null : later(startDate, pick(500)),
      };
      const months = Array.from({ length: 30 }, (_, count) => addMonths('2026-01', count));
      const charged = rentOf(terms, months[0], months[29]);
      for (const month of months)
        expect(rentDueIn(terms, month)).toBe(
          cents(charged.filter(({ dueDate }) => monthKey(dueDate) === month)),
        );
      expect(new Set(daysOf(charged, terms.rentDueDay)).size).toBe(
        daysOf(charged, terms.rentDueDay).length,
      );
    }
  });
});
