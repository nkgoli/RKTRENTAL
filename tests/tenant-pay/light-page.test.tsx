import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const load = vi.hoisted(() => vi.fn());
const leases = vi.hoisted(() => ({ rows: [] as { left: boolean }[] }));
vi.mock('@/components/lease-signing/LeaseAgreementList', () => ({
  leaseAgreements: async () => leases.rows,
}));
vi.mock('@/lib/auth/access', () => ({
  requireTenantRole: async () => ({ tenantId: 'own', organizationId: 'org', name: 'Live tenant' }),
}));
vi.mock('@/lib/tenant-pay', async (original) => ({
  ...(await original<typeof import('@/lib/tenant-pay')>()),
  loadTenantPayView: load,
}));
vi.mock('@/lib/payments/methods', () => ({ askAboutMethods: vi.fn() }));
vi.mock('@/app/(tenant)/pay/PayForm', () => ({
  PayForm: ({ totalDueCents, back }: { totalDueCents: number; back: string }) => (
    <p>
      Source amount {totalDueCents} back to {back}
    </p>
  ),
}));
import Pay from '@/app/(tenant)/pay/page';
import type { RentPart } from '@/lib/ledger';
import type { TenantPayView } from '@/lib/tenant-pay';
import { wordsOf } from '../support/line';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-04T12:00:00Z'), toFake: ['Date'] });
});
type View = ReturnType<typeof fixture>;
type Due = { dueDate: Date | null; dueBy?: Date };
/** It is to be paid by the day it is due on, unless a test gives them more time. */
const byThen = (due: Due) => ({ dueBy: due.dueDate, ...due });
/** All that is open is asked for, unless a test says otherwise. */
const see = async (view: (View & { open?: Due }) | null, notice?: string, now?: string) => {
  load.mockResolvedValue(
    view && {
      ...view,
      ...{ amountDue: byThen(view.amountDue), open: byThen(view.open ?? view.amountDue) },
    },
  );
  return renderToStaticMarkup(await Pay({ searchParams: Promise.resolve({ notice, now }) }));
};

const november = () => ({
  chargeId: 'november',
  kind: 'RENT',
  label: 'November rent',
  parts: undefined as RentPart[] | undefined,
  dueDate: new Date('2026-11-01'),
  amountCents: 256047,
  paidCents: 50000,
  outstandingCents: 206047,
  leftCents: 181047,
});
const fixture = () => ({
  leaseId: 'fixture',
  asked: 'what-was-due',
  propertyName: 'Source property',
  unitLabel: '7',
  graceDays: 5,
  lateFee: {
    chargeId: 'november',
    cents: 5000,
    after: new Date('2026-11-06'),
    automatic: false,
  } as { chargeId: string; cents: number; after: Date; automatic: boolean } | null,
  feeRate: 0,
  online: { test: true, takes: ['ach', 'card'], bankTakes: '1–2 days' } as TenantPayView['online'],
  methods: [] as TenantPayView['methods'],
  unconfirmed: [] as TenantPayView['unconfirmed'],
  over: false,
  autopay: { homes: [], next: [], covers: false, failed: false } as TenantPayView['autopay'],
  alsoDueCents: 0,
  later: [] as TenantPayView['later'],
  settled: { dueDate: new Date('2026-10-01'), way: false },
  next: { dueDate: new Date('2026-12-01'), amountCents: 256047 },
  amountDue: {
    dueDate: new Date('2026-11-01') as Date | null,
    totalDueCents: 181047,
    pendingCents: 25000,
    lines: [november()],
  },
  receipts: ['SUCCEEDED', 'PENDING', 'FAILED', 'REFUNDED'].map((status, i) => ({
    paymentId: String(i),
    label: `Source receipt ${i}`,
    date: new Date('2026-10-03'),
    amountCents: 50000,
    cardFeeCents: i ? 0 : 1450,
    status,
    statusLabel: ['Paid', 'On its way', 'Failed', 'Refunded'][i],
    ...(i ? {} : { method: 'Check 1042' }),
    ...(status === 'FAILED' && { reason: 'Not enough money' }),
    refunds: i
      ? []
      : [
          {
            ...{ amountCents: 5000, cardFeeCents: 145, method: 'Cash' },
            date: new Date('2026-10-20') as Date | null,
          },
          { amountCents: 2500, cardFeeCents: 0, date: null },
        ],
  })),
});

it('asks for what is left, and says what it is made of', async () => {
  const html = await see(fixture(), 'payment-duplicate');
  const text = wordsOf(html);
  for (const said of [
    'That payment was already recorded. You weren’t charged again.',
    'November rent$1,810.47Due November 1No late fee if paid by November 6',
    'November rent$500 paid$2,060.47On its way−$250',
    'Source amount 181047 back to /pay',
    'Receipts',
    'Source receipt 0October 3 · Check 1042 · $14.50 card fee$500',
    'RefundOctober 20 · Cash · $1.45 card fee−$50',
    'Refund−$25',
    'Source receipt 1October 3On its way $500',
    'Source receipt 2October 3 · Not enough moneyFailed $500',
    'Source receipt 3October 3Refunded $500',
  ])
    expect(text).toContain(said);
  expect(html).toContain('data-mark="soon"');
  expect(text).not.toContain('Autopay');
  expect(text).not.toContain('None yet');
});

it('says what the rent of a month is made of', async () => {
  const parts = [
    { name: null, cents: 251_047 },
    { name: 'Parking', cents: 7_500 },
    { name: 'Move-in special', cents: -2_500 },
  ];
  const view = fixture();
  const of = 'Rent $2,510.47 · Parking $75 · Move-in special −$25';
  view.amountDue.lines = [{ ...november(), parts }];
  expect(wordsOf(await see(view))).toContain(`November rent${of}$500 paid$2,060.47On its way−$250`);
  // Nothing was paid on it, so the heading and the amount say the rest.
  const whole = { ...november(), paidCents: 0, outstandingCents: 256047, leftCents: 256047 };
  Object.assign(view.amountDue, { totalDueCents: 256047, pendingCents: 0 });
  view.amountDue.lines = [{ ...whole, parts }];
  expect(wordsOf(await see(view))).toContain(`November rent$2,560.47${of}Due November 1`);
  view.amountDue.lines = [whole];
  expect(wordsOf(await see(view))).toContain('November rent$2,560.47Due November 1');
});

it('says when something is due that can wait', async () => {
  const view = fixture();
  view.later = [
    { dueDate: new Date('2026-11-23'), cents: 256047 },
    { dueDate: new Date('2026-12-15'), cents: 4000 },
  ];
  expect(wordsOf(await see({ ...view, alsoDueCents: 12500 }))).toContain(
    'On its way−$250Another $2,560.47 is due November 23Another $40 is due December 15' +
      'Another $125 is due after this',
  );
  // With all that can be paid by hand it is one of the lines.
  const next = {
    ...november(),
    ...{ chargeId: 'december', label: 'December rent', dueDate: new Date('2026-11-23') },
    ...{ paidCents: 0, outstandingCents: 256047, leftCents: 256047 },
  };
  const all = async () => {
    const open = { ...view.amountDue, lines: [november(), next], totalDueCents: 437094 };
    return wordsOf(await see({ ...view, open }, undefined, '1'));
  };
  const text = await all();
  expect(text).toContain(
    'Balance$4,370.94Due November 1No late fee if paid by November 6' +
      'November rent$500 paid$2,060.47December rentDue November 23$2,560.47On its way',
  );
  expect(text).not.toContain('Another');
  // From that day on it is due like the rest.
  vi.setSystemTime(new Date('2026-11-23T12:00:00Z'));
  expect(await all()).toContain('December rent$2,560.47');
  // The day above says it for all that is due on it.
  vi.setSystemTime(new Date('2026-10-28T12:00:00Z'));
  next.dueDate = november().dueDate;
  expect(await all()).toContain('December rent$2,560.47');
});

it('says one untouched rent once, and turns red after the grace period', async () => {
  const view = fixture();
  Object.assign(view.amountDue, { totalDueCents: 256047, pendingCents: 0 });
  Object.assign(view.amountDue.lines[0], {
    paidCents: 0,
    outstandingCents: 256047,
    leftCents: 256047,
  });
  const text = wordsOf(await see(view));
  expect(text.match(/\$2,560\.47/g)).toHaveLength(1);
  expect(text).not.toContain('On its way−');
  vi.setSystemTime(new Date('2026-11-07T12:00:00Z'));
  const late = await see(view);
  expect(late).toContain('data-mark="late"');
  expect(wordsOf(late)).toContain('Due November 1Grace period ended November 6');
  // What another lease of theirs is owed comes after it.
  expect(wordsOf(await see({ ...view, alsoDueCents: 12500 }))).toContain(
    'Another $125 is due after this',
  );
});

it('names the late fee, and the day after which the app adds it by itself', async () => {
  const view = fixture();
  Object.assign(view.lateFee!, { automatic: true });
  const said = async () => wordsOf(await see(view));
  expect(await said()).toContain('Due November 1$50 late fee after November 6');
  // It is added some hours later.
  vi.setSystemTime(new Date('2026-11-07T02:00:00Z'));
  expect(await said()).toContain('Due November 1Grace period ended November 6');
  vi.setSystemTime(new Date('2026-11-01T12:00:00Z'));
  // An older fee is due before this rent.
  view.amountDue.lines.unshift({
    ...november(),
    chargeId: 'fee',
    kind: 'LATE_FEE',
    label: 'Late fee',
    dueDate: new Date('2026-10-07'),
    paidCents: 0,
    outstandingCents: 7500,
    leftCents: 7500,
  });
  view.amountDue.dueDate = new Date('2026-10-07');
  expect(await said()).toContain('Due October 7Late fee$75');
  expect(await said()).toContain('November rent$500 paid$50 late fee after November 6$2,060.47');
  // Without days of grace, a manager's own fee isn't spoken of.
  view.graceDays = 0;
  expect(await said()).toContain('$50 late fee after');
  Object.assign(view.lateFee!, { automatic: false });
  expect(await said()).not.toMatch(/late fee after|No late fee/);
});

it('says the day of somebody who was given more time, and says it once', async () => {
  const view = fixture();
  const until = new Date('2026-11-15');
  const due = { ...view.amountDue, dueBy: until };
  Object.assign(due.lines[0], { payBy: until });
  Object.assign(view.lateFee!, { after: until });
  const said = async (change = {}) =>
    wordsOf(await see({ ...view, amountDue: due, pendingCents: 0, ...change } as View));
  vi.setSystemTime(new Date('2026-11-14T12:00:00Z'));
  expect(await see({ ...view, amountDue: due })).toContain('data-mark="soon"');
  expect(await said()).toContain('November rent$1,810.47Due November 15November rent');
  const automatic = { lateFee: { ...view.lateFee!, automatic: true } };
  expect(await said(automatic)).toContain('Due November 15$50 late fee after November 15');
  // What is due sooner is what the day above is about.
  due.lines.push({
    ...november(),
    ...{ chargeId: 'key', kind: 'OTHER', label: 'Lost key', dueDate: new Date('2026-11-10') },
    ...{ paidCents: 0, outstandingCents: 7500, leftCents: 7500 },
  });
  due.dueBy = new Date('2026-11-10');
  expect(await said()).toContain(
    'Due November 10November rent$500 paidDue November 15$2,060.47Lost key$75',
  );
  due.lines.pop();
  due.dueBy = until;
  vi.setSystemTime(new Date('2026-11-16T12:00:00Z'));
  expect(await see({ ...view, amountDue: due })).toContain('data-mark="late"');
  for (const change of [{}, automatic])
    expect(await said(change)).toContain('Due November 15November rent');
});

it('speaks of no late fee where none can come', async () => {
  const view = { ...fixture(), lateFee: null };
  expect(wordsOf(await see(view))).toContain('Due November 1November rent');
  vi.setSystemTime(new Date('2026-11-07T12:00:00Z'));
  const late = await see(view);
  expect(late).toContain('data-mark="late"');
  expect(wordsOf(late)).not.toMatch(/late fee|Grace/);
});

it('has no color of its own for a rent that can wait', async () => {
  const view = fixture();
  view.amountDue.dueDate = new Date('2026-12-01');
  Object.assign(view.amountDue.lines[0], { dueDate: view.amountDue.dueDate });
  view.settled = { dueDate: new Date('2026-11-01'), way: false };
  expect(await see(view)).toContain('data-mark="plain"');
});

it('asks for nothing while all of it is on its way', async () => {
  const view = fixture();
  Object.assign(view, { settled: { dueDate: new Date('2026-11-01'), way: true } });
  Object.assign(view.amountDue, { dueDate: null, totalDueCents: 0, pendingCents: 206047 });
  Object.assign(view.amountDue.lines[0], { leftCents: 0 });
  const html = await see(view, 'nothing-due');
  const text = wordsOf(html);
  // The month that the money is for, not the one that is running.
  for (const said of [
    'November is on its way$2,060.47 from your bank',
    'Nothing is left to pay. You weren’t charged.',
    'Payment methodsNone savedAdd a payment method',
  ])
    expect(text).toContain(said);
  expect(html).toContain('data-mark="way"');
  for (const said of ['Source amount', 'race period', 'No late fee', 'Pay November'])
    expect(text).not.toContain(said);
});

it('offers to save a payment method when everything is paid, and to look again without a lease', async () => {
  expect(wordsOf(await see(null))).toBe('No active lease yetCheck again');
  // Whoever moved out before the others isn't waiting for one.
  leases.rows = [{ left: true }];
  expect(wordsOf(await see(null))).toBe('Nothing to paySee your lease');
  leases.rows = [];
  const view = fixture();
  Object.assign(view.amountDue, { dueDate: null, lines: [], totalDueCents: 0, pendingCents: 0 });
  view.receipts = [];
  const html = await see(view);
  expect(wordsOf(html)).toBe(
    'October is paidNext: $2,560.47 on December 1' +
      'Payment methodsNone savedAdd a payment methodReceiptsNone yet',
  );
  expect(html).toContain('data-mark="paid"');
  expect(html).toContain('href="/pay/methods"');
  view.methods = [
    { id: 'bank', type: 'ach', last4: '6789', brand: null, funding: null },
    { id: 'card', type: 'card', last4: '4242', brand: 'Visa', funding: 'credit' },
    { id: 'debit', type: 'card', last4: '5556', brand: 'Visa', funding: 'debit' },
  ];
  const saved = wordsOf(await see(view));
  expect(saved).toContain(
    'Payment methodsEditBank transfer (ACH)••••6789Credit cardVisa ••••4242' +
      'Debit cardVisa ••••5556Receipts',
  );
});

it('takes what is left from somebody who moved out, without the things of a running lease', async () => {
  const view = { ...fixture(), over: true, lateFee: null };
  view.amountDue.lines.push({
    ...november(),
    chargeId: 'fee',
    kind: 'LATE_FEE',
    label: 'Late fee',
    paidCents: 0,
    outstandingCents: 7500,
    leftCents: 7500,
  });
  const owing = wordsOf(await see(view));
  for (const text of ['Balance$1,810.47', 'Late fee$75', 'Source amount 181047', 'Receipts'])
    expect(owing).toContain(text);
  for (const text of ['race period', 'No late fee']) expect(owing).not.toContain(text);

  // A single rent says which one it is.
  view.amountDue = { ...view.amountDue, lines: [november()], pendingCents: 0 };
  expect(wordsOf(await see(view))).toContain('November rent$1,810.47Due November 1');

  view.amountDue = { ...view.amountDue, lines: [], totalDueCents: 0 };
  const settled = wordsOf(await see(view, 'paid'));
  expect(settled).toContain('All paid');
  expect(settled).toContain('Payment received.');
  expect(settled).not.toContain('Payment methods');
});

it.each([
  ['failed-declined', 'The payment didn’t go through: declined by the bank. Nothing was charged.'],
  ['failed-expired', 'The payment didn’t go through: card expired. Nothing was charged.'],
  ['payment-unconfirmed', 'The bank hasn’t answered yet. See your receipts before you pay again.'],
  ['invalid-method', 'That payment method can’t be used. Choose another one.'],
  ['unavailable', 'Online payments are off. Nothing was charged.'],
  ['method-added', 'Payment method added.'],
])('says what came of a payment or a payment method: %s', async (notice, text) => {
  expect(await see(fixture(), notice)).toContain(text);
});

it('says nothing about what it doesn’t know', async () => {
  const quiet = await see(fixture());
  for (const notice of ['failed-', 'failed-constructor', 'toString', 'nonsense'])
    expect(await see(fixture(), notice)).toBe(quiet);
});

it('still says what is due while nobody takes payments online', async () => {
  const view = { ...fixture(), online: null };
  const text = wordsOf(await see(view));
  expect(text).toContain('November rent$1,810.47Due November 1');
  expect(text).toContain(
    'Pay withOnline payments are off. Ask your property manager how to pay.Receipts',
  );
  expect(text).not.toContain('Source amount');
  Object.assign(view.amountDue, { dueDate: null, lines: [], totalDueCents: 0, pendingCents: 0 });
  expect(wordsOf(await see(view))).not.toMatch(/Payment methods|Pay with|Pay now/);
});

describe('with autopay', () => {
  const day = (date: string) => new Date(`${date}T00:00:00Z`);
  const one = {
    unitId: 'unit-7',
    name: 'Source property 7',
    state: 'TX',
    leaseId: 'fixture',
    leaseIds: ['fixture'],
    startsOn: day('2026-01-01'),
    people: 1,
    rentCents: 256047,
    onlineOff: false,
    others: { cents: 0, all: false },
    planned: [],
  };
  const first = [
    {
      daysBefore: 0,
      on: day('2026-12-01'),
      dueDate: day('2026-12-01'),
      cents: 256047,
      openCents: 256047,
      rentCents: 256047,
      monthlyCents: 256047,
    },
  ];
  const next = { on: day('2026-12-01'), dueDate: day('2026-12-01'), cents: 256047 };
  const on = {
    daysBefore: 0,
    shareCents: null,
    upToCents: 256047,
    method: { id: 'bank', type: 'ach' as const, last4: '6789', funding: null },
    next,
    wantedCents: null as number | null,
    failed: [] as Date[],
    paused: false,
  };
  const december = { ...november(), chargeId: 'december', label: 'December rent' };
  /** November is paid, and December is autopay's to pay. */
  const covered = () => ({
    ...fixture(),
    settled: { dueDate: day('2026-11-01'), way: false },
    amountDue: {
      dueDate: null,
      totalDueCents: 0,
      pendingCents: 0,
      lines: [{ ...december, dueDate: day('2026-12-01'), paidCents: 0, leftCents: 0 }],
    },
    open: {
      dueDate: day('2026-12-01'),
      totalDueCents: 256047,
      pendingCents: 0,
      lines: [{ ...december, dueDate: day('2026-12-01'), paidCents: 0, leftCents: 256047 }],
    },
    autopay: {
      homes: [{ ...one, on, first }],
      next: [{ ...next, leaseId: 'fixture', who: null }],
      covers: true,
      failed: false,
    },
  });

  it('offers it where there is rent to come', async () => {
    const off = { ...one, on: null };
    const with_ = (homes: TenantPayView['autopay']['homes']) => ({
      ...fixture(),
      autopay: { homes, next: [], covers: false, failed: false },
    });
    const html = await see(with_([{ ...off, first }]));
    expect(wordsOf(html)).toContain('AutopayOffSet up autopay');
    expect(html).toContain('href="/pay/autopay?home=unit-7"');
    // Payments aren't connected, or they are moving out.
    expect(wordsOf(await see(with_([{ ...off, first: [] }])))).not.toContain('Autopay');
    // More than one home is told apart by its name.
    const both = with_([
      { ...off, first },
      { ...one, unitId: 'loft', name: 'Loft', on, first },
    ]);
    expect(wordsOf(await see(both))).toContain(
      'Autopay for Source property 7OffSet up autopay' +
        'Autopay for LoftChangeOn the due dayBank transfer ••••6789',
    );
  });

  it('asks for nothing that it is going to pay', async () => {
    const html = await see(covered());
    const text = wordsOf(html);
    expect(text).toContain('November is paidAutopay: $2,560.47 on December 1Pay now');
    expect(text).toContain('AutopayChangeOn the due dayBank transfer ••••6789Payment methods');
    expect(html).toContain('data-mark="paid"');
    expect(html).not.toContain('Source amount');
    // Somebody who wants to pay it now can.
    const byHand = wordsOf(await see(covered(), undefined, '1'));
    expect(byHand).toContain('December rent$2,560.47Due December 1');
    // Whoever adds a card there comes back to it.
    expect(byHand).toContain('Source amount 256047 back to /pay?now=1');
    expect(byHand).not.toContain('Autopay−');
  });

  it('asks for what is left besides it', async () => {
    const view = covered();
    const deposit = { ...november(), chargeId: 'deposit', kind: 'DEPOSIT', label: 'Pet deposit' };
    Object.assign(view.amountDue, {
      dueDate: day('2026-12-01'),
      totalDueCents: 30000,
      lines: [
        { ...deposit, paidCents: 0, outstandingCents: 30000, leftCents: 30000 },
        ...view.amountDue.lines.map((line) => ({ ...line, outstandingCents: 256047 })),
      ],
    });
    expect(wordsOf(await see(view))).toContain(
      'Balance$300Due December 1' +
        'Pet deposit$300December rent$2,560.47AutopayDecember 1−$2,560.47',
    );
    // A roommate's part has their name.
    const next = [{ ...view.autopay.next[0], who: 'Casey', cents: 100000 }];
    expect(wordsOf(await see({ ...view, autopay: { ...view.autopay, next } }))).toContain(
      'Casey’s autopayDecember 1−$1,000',
    );
  });

  it('says when it didn’t work, and when the rent has gone up', async () => {
    const failed = { ...covered().autopay, covers: false, failed: true };
    expect(wordsOf(await see({ ...fixture(), autopay: failed }))).toContain(
      'Autopay didn’t go throughAutopay: $2,560.47 on December 1',
    );
    const view = covered();
    view.autopay.homes[0].on = { ...on, wantedCents: 270000 };
    expect(wordsOf(await see(view))).toContain('Bank transfer ••••6789Raise to $2,700');
    view.autopay.homes[0].on = { ...on, next: null as never, paused: true };
    expect(wordsOf(await see(view))).toContain('AutopayChangePausedBank transfer ••••6789');
  });
});
