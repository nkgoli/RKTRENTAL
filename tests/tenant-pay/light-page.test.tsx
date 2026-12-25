import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';

const load = vi.hoisted(() => vi.fn());
vi.mock('@/lib/auth/access', () => ({
  requireTenantRole: async () => ({ tenantId: 'own', organizationId: 'org', name: 'Live tenant' }),
}));
vi.mock('@/lib/tenant-pay', async (original) => ({
  ...(await original<typeof import('@/lib/tenant-pay')>()),
  loadTenantPayView: load,
}));
vi.mock('@/app/(tenant)/pay/PayForm', () => ({
  PayForm: ({ totalDueCents }: { totalDueCents: number }) => <p>Source amount {totalDueCents}</p>,
  PaymentMethods: () => <p>Add methods</p>,
}));
import Pay from '@/app/(tenant)/pay/page';
import { wordsOf } from '../support/line';

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-11-04T12:00:00Z'), toFake: ['Date'] });
});
const see = async (view: unknown, notice?: string) => {
  load.mockResolvedValue(view);
  return renderToStaticMarkup(await Pay({ searchParams: Promise.resolve({ notice }) }));
};

const november = () => ({
  chargeId: 'november',
  kind: 'RENT',
  label: 'November rent',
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
  passFees: false,
  methods: [],
  over: false,
  hadAutopay: false,
  alsoDueCents: 0,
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
    status,
    statusLabel: ['Paid', 'On its way', 'Failed', 'Refunded'][i],
    ...(i ? {} : { method: 'Check 1042' }),
  })),
});

it('asks for what is left, and says what it is made of', async () => {
  const html = await see(fixture(), 'payment-duplicate');
  const text = wordsOf(html);
  for (const said of [
    'That payment was already recorded. You weren’t charged again.',
    'November rent$1,810.47Due November 1No late fee if paid by November 6',
    'November rent$500 paid$2,060.47On its way−$250',
    'Source amount 181047',
    'Receipts',
    'Source receipt 0October 3 · Check 1042$500',
    'Source receipt 1October 3On its way $500',
    'Source receipt 2October 3Failed $500',
    'Source receipt 3October 3Refunded $500',
  ])
    expect(text).toContain(said);
  expect(html).toContain('data-mark="soon"');
  expect(text).not.toContain('Autopay');
  expect(text).not.toContain('None yet');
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
    'Add methods',
  ])
    expect(text).toContain(said);
  expect(html).toContain('data-mark="way"');
  for (const said of ['Source amount', 'race period', 'No late fee', 'Pay November'])
    expect(text).not.toContain(said);
});

it('offers to save a payment method when everything is paid, and to look again without a lease', async () => {
  expect(wordsOf(await see(null))).toBe('No active lease yetCheck again');
  const view = fixture();
  Object.assign(view.amountDue, { dueDate: null, lines: [], totalDueCents: 0, pendingCents: 0 });
  view.receipts = [];
  const html = await see(view);
  expect(wordsOf(html)).toBe(
    'October is paidNext: $2,560.47 on December 1Add methodsReceiptsNone yet',
  );
  expect(html).toContain('data-mark="paid"');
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
  expect(settled).not.toContain('Add methods');
});

it.each([
  ['paid-not-saved', 'Payment received. The payment method could not be saved.'],
  ['pending-not-saved', 'Bank payment started. The payment method could not be saved.'],
])('keeps a payment apart from saving its method: %s', async (notice, text) => {
  expect(await see(fixture(), notice)).toContain(text);
});

it('tells a tenant who had switched autopay on that nobody pays for them', async () => {
  const html = await see({ ...fixture(), hadAutopay: true });
  expect(html).toContain('Autopay isn’t available. Please pay here each month.');
  expect(html).toContain('Got it');
  expect(html).not.toContain('role="switch"');
});
