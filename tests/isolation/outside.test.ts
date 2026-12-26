import './mocks';
import { createHmac } from 'node:crypto';
import twilio from 'twilio';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { POST as provider } from '@/app/api/webhooks/[provider]/route';
import { POST as texts } from '@/app/api/webhooks/notifications/twilio/route';
import { runAutopay } from '@/lib/autopay/round';
import { addDueLateFees } from '@/lib/ledger/automatic-fees';
import { ensureRentCharges } from '@/lib/ledger/store';
import { askAboutPayments } from '@/lib/ledger/unanswered';
import { sendDueNotices } from '@/lib/notifications/daily';
import { NOTICE_KINDS } from '@/lib/notifications/kinds';
import { setNotice } from '@/lib/notifications/settings';
import { attempt, begin, db, end, keepFiles, ORIGIN } from './frame';
import { completeLandlord } from './landlord';
import { secretsIn, secretsOf } from './secrets';
import { params } from './suite';

/**
 * What nobody signed in asks for: what payment, screening and text message providers report, and
 * what the server does by itself for everybody.
 */
const SECRET = 'disposable-test-only-webhook-secret';
const CALLBACK = `${ORIGIN}/api/webhooks/notifications/twilio`;
vi.stubEnv('MOCK_WEBHOOK_SECRET', SECRET);
vi.stubEnv('STRIPE_WEBHOOK_SECRET', SECRET);
vi.stubEnv('REMINDERS_TWILIO_CALLBACK_URL', CALLBACK);

/** During the day, when emails go out. */
const now = new Date(`${new Date().toISOString().slice(0, 10)}T18:00:00.000Z`);
const day = (days: number) => new Date(new Date(now).setUTCHours(0, 0, 0, 0) + days * 86_400_000);
/** What rent is due on that day of each month, or on one of the next three: some months have no 29th. */
const dueFrom = (days: number) =>
  [0, 1, 2, 3].map((n) => day(days + n).getUTCDate()).find((date) => date <= 28);

/** A landlord whose providers have something to say, each about something of this landlord. */
async function connected(word: string) {
  const of = await completeLandlord(db, word, now);
  const own = { organizationId: of.organizationId };
  const prefix = `RR_REMINDER_${word.toUpperCase()}`;
  const account = {
    sid: `account-of-${word}`,
    token: `token-of-${word}`,
    from: `+1512555${word.length}`,
  };
  vi.stubEnv(`${prefix}_TWILIO_ACCOUNT_SID`, account.sid);
  vi.stubEnv(`${prefix}_TWILIO_AUTH_TOKEN`, account.token);
  vi.stubEnv(`${prefix}_TWILIO_FROM`, account.from);
  await db.providerConnection.createMany({
    data: (
      [
        ['PAYMENTS', 'mock', {}],
        ['PAYMENTS', 'stripe', {}],
        ['SMS', 'twilio', { credentialPrefix: prefix }],
      ] as const
    ).map(([kind, name, settings]) => ({
      ...own,
      kind,
      provider: name,
      status: 'CONNECTED' as const,
      settings,
    })),
  });
  const { providerReference: payment } = await db.payment.findUniqueOrThrow({
    where: { id: of.payment.bank },
  });
  // Her card was asked for rent, and the answer got lost on the way.
  await db.payment.create({
    data: {
      ...own,
      leaseId: of.lease.signed,
      paymentMethodId: of.method.card,
      amount: '45.50',
      cardFee: '1.32',
      status: 'PENDING',
      requestKey: `rent-of-${word}`,
      askedAt: new Date(now.getTime() - 600_000),
    },
  });
  const payout = `payout_on_its_way_of_${word}`;
  await db.payout.create({
    data: {
      ...own,
      propertyId: of.property.court,
      month: of.month.now,
      provider: 'mock',
      providerReference: payout,
      amount: '910.00',
      status: 'in_transit',
      arrivalDate: now,
    },
  });
  const report = `report_of_${word}`;
  await db.screeningReport.create({
    data: {
      ...own,
      applicationId: of.application.toScreen,
      provider: 'transunion',
      providerReference: report,
      status: 'pending',
    },
  });
  // A reason for each automatic email, whatever day it is.
  for (const kind of NOTICE_KINDS)
    await setNotice({ ...own, subjectId: of.user.manager }, kind, true, { now: day(-40) });
  for (const [name, rentDueDay, endDate] of [
    ['Una', dueFrom(0), day(300)],
    ['Vera', dueFrom(-10), day(300)],
    ['Walt', dueFrom(-20), day(20)],
  ] as const) {
    const { id: unitId } = await db.unit.create({
      data: {
        ...own,
        propertyId: of.property.court,
        number: `${name} ${word}`,
        status: 'OCCUPIED',
        bedrooms: 1,
        bathrooms: '1.0',
      },
    });
    const { id: tenantId } = await db.tenant.create({
      data: { ...own, name: `${name} ${word}`, email: `${name}.${word}@example.com` },
    });
    const { id: leaseId } = await db.lease.create({
      data: {
        ...own,
        unitId,
        startDate: day(-90),
        endDate,
        monthlyRent: '1400',
        deposit: '0',
        rentDueDay,
        graceDays: 3,
        lateFee: '60',
        status: 'ACTIVE',
      },
    });
    await db.leaseTenant.create({ data: { ...own, leaseId, tenantId, isPrimary: true } });
    if (name !== 'Una') continue;
    // Her rent is due in the next days, and autopay pays it before that.
    const { id: paymentMethodId } = await db.paymentMethod.create({
      data: {
        ...own,
        tenantId,
        provider: 'mock',
        providerToken: `pm_of_${name}_${word}`,
        type: 'ach',
        last4: '6789',
      },
    });
    await db.autopay.create({
      data: {
        ...{ ...own, tenantId, unitId, paymentMethodId },
        daysBefore: 5,
        upTo: '1400',
        since: day(-40),
        agreedAt: day(-40),
      },
    });
  }
  // The app has known these leases for some weeks: it says nothing of rent from before.
  for (const date of [day(-20), now]) await ensureRentCharges(of.organizationId, date, db);
  await db.charge.updateMany({ where: own, data: { createdAt: day(-60) } });
  const text = await db.paymentReminderAttempt.update({
    where: { id: of.attempt },
    data: {
      provider: 'twilio',
      providerId: null,
      recipient: `+1737555${word.length}`,
      status: 'SENDING',
    },
  });
  return { ...of, account, sent: { payment: payment!, payout, report }, text };
}
type Connected = Awaited<ReturnType<typeof connected>>;

let ours: Connected;
let theirs: Connected;

/** What became of it, for the landlord it was about and for the other one. */
async function happens(
  what: () => Promise<unknown>,
  about: Connected,
  other: Connected,
  sent = '',
) {
  const secrets = await secretsOf(db, other);
  const ran = await attempt(null, what, [about.organizationId, other.organizationId]);
  return {
    answer: ran.answer,
    changed: ran.changed(about.organizationId),
    changedThere: ran.changed(other.organizationId),
    learned: secretsIn(`${ran.answer}\n${ran.rowsNow}`, secrets, [sent]),
  };
}

/** Every kind of automatic email that each of the two landlords has sent. */
async function emails() {
  await sendDueNotices({ now });
  const sent = await db.emailDelivery.findMany({ select: { organizationId: true, kind: true } });
  const by = ({ organizationId }: Connected, name: string) =>
    sent.some((email) => email.organizationId === organizationId && email.kind === name);
  return NOTICE_KINDS.filter((name) => by(ours, name) && by(theirs, name)).join();
}

type Event = { kind: 'payment' | 'payout' | 'report'; from: 'mock' | 'stripe'; type: string };
const events: Event[] = [
  { kind: 'payment', from: 'mock', type: 'payment.succeeded' },
  { kind: 'payment', from: 'mock', type: 'payment.failed' },
  { kind: 'payment', from: 'mock', type: 'payment.refunded' },
  { kind: 'payment', from: 'stripe', type: 'payment_intent.succeeded' },
  { kind: 'payment', from: 'stripe', type: 'payment_intent.payment_failed' },
  { kind: 'payment', from: 'stripe', type: 'charge.refunded' },
  { kind: 'payout', from: 'mock', type: 'payout.paid' },
  { kind: 'payout', from: 'mock', type: 'payout.failed' },
  { kind: 'report', from: 'mock', type: 'screening.completed' },
];
/** The provider reports something of `whose`, and says that it is `of` this landlord. */
function reported({ kind, from, type }: Event, of: Connected, whose: Connected) {
  const { organizationId } = of;
  const reference = whose.sent[kind];
  const body = JSON.stringify({
    id: `event of ${type}`,
    type,
    organizationId,
    data:
      from === 'stripe'
        ? {
            object: {
              id: reference,
              payment_intent: reference,
              amount_refunded: 5_000,
              metadata: { organizationId },
            },
          }
        : kind === 'report'
          ? {
              provider: 'transunion',
              applicationId: whose.application.toScreen,
              providerReference: reference,
              status: 'complete',
              creditScore: 700,
            }
          : { providerReference: reference },
  });
  const at = Math.floor(Date.now() / 1_000);
  const sum = createHmac('sha256', SECRET).update(`${at}.${body}`).digest('hex');
  const request = new Request(`${ORIGIN}/api/webhooks/${from}`, {
    method: 'POST',
    body,
    headers: { [from === 'mock' ? 'x-mock-signature' : 'stripe-signature']: `t=${at},v1=${sum}` },
  });
  return () => provider(request, params({ provider: from }));
}

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('what comes from outside', () => {
  beforeAll(async () => {
    vi.useFakeTimers({ toFake: ['Date'], now });
    await begin();
    ours = await connected('Ashquill');
    theirs = await connected('Bramblewick');
    await keepFiles();
  }, 120_000);
  afterAll(end);

  describe('what a provider reports', () => {
    it.each(events)('$from $type is about one landlord', async (event) => {
      const table = { payment: 'Payment', payout: 'Payout', report: 'ScreeningReport' }[event.kind];

      const right = await happens(reported(event, theirs, theirs), theirs, ours);
      expect(right.answer).toMatch(/^200/);
      expect(right.changed).toContain(table);
      expect(right).toMatchObject({ changedThere: [], learned: [] });

      // Theirs, but it says that it is ours.
      const wrong = await happens(
        reported(event, ours, theirs),
        ours,
        theirs,
        theirs.sent[event.kind],
      );
      expect(wrong.changed).not.toContain(table);
      expect(wrong).toMatchObject({ changedThere: [], learned: [] });
    });

    it('is about whoever the event was for the first time', async () => {
      const [event] = events;
      const twice = await happens(
        async () => {
          await reported(event, theirs, theirs)();
          return reported(event, ours, ours)();
        },
        ours,
        theirs,
      );
      expect(twice.answer).toMatch(/^409/);
      expect(twice.changed).not.toContain('Payment');
      expect(twice.learned).toEqual([]);
    });

    it('about a text message counts only with that landlord’s own key', async () => {
      const delivered = (signedBy: Connected) => () => {
        const { account, text } = theirs;
        const url = `${CALLBACK}?attemptId=${text.id}`;
        const said = {
          AccountSid: account.sid,
          To: text.recipient,
          From: account.from,
          MessageSid: `SM${'0'.repeat(32)}`,
          MessageStatus: 'failed',
          // Whoever has answered STOP gets none any more.
          ErrorCode: '21610',
        };
        return texts(
          new Request(url, {
            method: 'POST',
            body: new URLSearchParams(said),
            headers: {
              'x-twilio-signature': twilio.getExpectedTwilioSignature(
                signedBy.account.token,
                url,
                said,
              ),
            },
          }),
        );
      };
      const right = await happens(delivered(theirs), theirs, ours);
      expect(right.answer).toMatch(/^204/);
      expect(right.changed.sort()).toEqual(['PaymentReminderAttempt', 'Tenant']);
      expect(right).toMatchObject({ changedThere: [], learned: [] });
      const wrong = await happens(delivered(ours), theirs, ours);
      expect(wrong.answer).toMatch(/^403/);
      expect(wrong).toMatchObject({ changed: [], changedThere: [], learned: [] });
    });
  });

  describe('what the server does by itself', () => {
    it.each([
      { job: 'automatic emails', run: emails, table: 'EmailDelivery', says: NOTICE_KINDS.join() },
      {
        job: 'news of bank payments',
        run: () => askAboutPayments({ now }),
        table: 'Payment',
        says: '',
      },
      { job: 'autopay', run: () => runAutopay({ now }), table: 'AutopayRun', says: '' },
      {
        job: 'automatic late fees',
        run: () => addDueLateFees({ now }),
        table: 'Charge',
        says: '',
      },
    ])('$job stay with each landlord', async ({ run, table, says }) => {
      for (const [one, other] of [
        [ours, theirs],
        [theirs, ours],
      ]) {
        const { answer, changed, changedThere, learned } = await happens(run, one, other);
        expect(answer).toContain(says);
        expect(changed).toContain(table);
        expect(changedThere).toEqual(changed);
        expect(learned).toEqual([]);
      }
    });
  });
});
