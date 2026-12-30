import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { FROM_LISTING } from '@/lib/applications/invitation-policy';
import { connect } from '@/lib/db/connect';
import { chooseApplicant, saveRules } from '@/lib/leasing/applicants';
import type { MailChannel, OpenChannel } from '@/lib/mail/channel';
import type { ReminderTransport } from '@/lib/notifications/reminder-transport';
import { decline, declining, letterKey, letterOf, sendLetter } from '@/lib/screening/decline';
import { recordReport } from '@/lib/screening/review';
import { applied as appliedTo } from './applied';
import { d } from './landlord';
import { keepsGoing, rolledBack } from './rolled-back';

const now = new Date('2026-12-26T15:00:00.000Z');
const company = {
  name: 'Clearview Screening',
  address: '100 Example St, Austin, TX 78701',
  phone: '512-555-0100',
};
const score = { on: '2026-12-26', low: 350, high: 850, factors: ['Too many late payments'] };
const form = (given: Record<string, string | string[]>) => {
  const data = new FormData();
  for (const [name, value] of Object.entries(given))
    for (const one of [value].flat()) data.append(name, one);
  return data;
};
/** All there is to fill in for somebody whose score is too low. */
const overCredit = {
  ...{ reason: 'credit', email: 'on', company: 'on' },
  ...company,
  ...{ on: score.on, low: '350', high: '850', factors: score.factors.join('\n') },
};
/** A mail server that takes everything, or answers what it is told to. */
function server() {
  const send = vi.fn<ReminderTransport['send']>(async () => ({ status: 'ACCEPTED' }));
  const channel: OpenChannel = {
    ...{ mode: 'live', origin: 'https://homes.example.test' },
    transport: { name: 'smtp', send },
  };
  return { channel, send, sent: () => send.mock.calls.map(([message]) => message) };
}
const OFF: MailChannel = { mode: 'off', reason: 'Email isn’t set up.' };

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('declining applicants (PostgreSQL)', () => {
  const database = connect();
  afterAll(() => database.$disconnect());

  async function landlord(client: PrismaClient, home?: Parameters<typeof appliedTo>[2]) {
    const h = await appliedTo(client, now, home);
    const { organizationId } = h;
    const sender = {
      ...{ organizationId, subjectId: 'manager' },
      ...{ name: 'Morgan Manager', email: 'morgan@example.test' },
    };
    return {
      ...h,
      sender,
      client,
      write: (...ids: string[]) => declining(organizationId, ids, { client, now }),
      decline: (
        ids: string[],
        given: Parameters<typeof form>[0],
        channel = server().channel as MailChannel,
      ) => decline(sender, ids, form(given), channel, { client, now }),
      again: (id: string, channel: MailChannel) => sendLetter(sender, id, channel, { client }),
      mails: () =>
        client.emailDelivery.findMany({ where: { organizationId }, orderBy: { sentAt: 'asc' } }),
      /** Somebody signs for a home. */
      sign: async (tenantId: string, unitId = h.unit.id) => {
        const lease = await client.lease.create({
          data: {
            ...{ organizationId, unitId, startDate: d('2027-01-01'), endDate: d('2027-12-31') },
            ...{ monthlyRent: '1500', deposit: '0', status: 'ACTIVE', eSignStatus: 'SIGNED' },
            signedAt: d('2026-12-23'),
          },
        });
        await client.leaseTenant.create({
          data: { organizationId, leaseId: lease.id, tenantId, isPrimary: true },
        });
      },
    };
  }
  type At = Awaited<ReturnType<typeof landlord>>;
  const check = (
    name: string,
    run: (at: At) => Promise<void>,
    home?: Parameters<typeof appliedTo>[2],
  ) =>
    it(
      name,
      () => rolledBack(database, async (inside) => run(await landlord(keepsGoing(inside), home))),
      30_000,
    );
  const rules = { incomeTimes: 3, credit: 650 };

  check('writes a letter from what the app knows', async (h) => {
    await saveRules(h.organizationId, rules, h.client);
    const id = await h.apply();
    await h.report(id, {
      ...{ income: '4000.00', credit: 612, background: 'review', evictions: 'clear' },
    });
    const { applicantEmail } = await h.see(id);
    expect(await h.write(id)).toEqual([
      {
        ...{ id, email: applicantEmail, asks: true },
        letter: {
          ...{ to: 'Elena Vargas', home: 'Test Oaks · Unit 1', state: 'TX' },
          ...{ from: 'Harbor Homes LLC', other: '', company: null },
          reasons: ['income', 'credit', 'background'],
          short: rules,
          score: { points: 612, on: '2026-12-26', low: 300, high: 850, factors: [] },
        },
      },
    ]);
  });

  check('suggests nothing about somebody who meets the rules', async (h) => {
    await saveRules(h.organizationId, rules, h.client);
    const id = await h.apply();
    await h.report(id, { income: '4500.00', credit: 650, background: 'clear' });
    const [{ letter }] = await h.write(id);
    expect(letter).toMatchObject({ reasons: [], short: { incomeTimes: null, credit: null } });
  });

  check('writes to somebody nobody has a report on', async (h) => {
    const id = await h.apply();
    const [{ letter, asks }] = await h.write(id);
    expect(asks).toBe(false);
    expect(letter).toMatchObject({ reasons: [], company: null, score: null });
    // One that isn't finished says nothing yet.
    await h.client.screeningReport.create({
      data: {
        ...{ organizationId: h.organizationId, applicationId: id, provider: 'mock' },
        ...{ providerReference: `r-${id}`, status: 'pending', summary: {} },
      },
    });
    expect((await h.write(id))[0]).toMatchObject({ asks: false, letter: { score: null } });
  });

  check('counts what those who move in together earn together', async (h) => {
    await saveRules(h.organizationId, rules, h.client);
    const { id: applicationGroupId } = await h.client.applicationGroup.create({
      data: { organizationId: h.organizationId, unitId: h.unit.id },
    });
    const elena = await h.apply({ applicationGroupId, monthlyIncome: '2500' });
    const ivo = await h.apply({
      ...{ applicationGroupId, monthlyIncome: '2100.50', applicantName: 'Ivo Park' },
    });
    const reasons = async (...ids: string[]) =>
      (await h.write(...ids)).map(({ letter }) => letter.reasons);
    expect(await reasons(elena, ivo)).toEqual([[], []]);
    // Without the other one it isn't enough.
    await h.decline([ivo], { reason: 'references' });
    expect(await reasons(elena)).toEqual([['income']]);
  });

  check('doesn’t give away an address that the listing keeps to itself', async (h) => {
    const { organizationId } = h;
    await h.client.unit.update({ where: { id: h.unit.id }, data: { bedrooms: 2 } });
    const id = await h.apply();
    const key = randomUUID();
    await h.client.applicationInvitation.create({
      data: {
        ...{ organizationId, unitId: h.unit.id, applicationId: id, createdBy: FROM_LISTING },
        ...{ applicantName: 'Elena Vargas', applicantEmail: `${key}@example.test` },
        ...{ requestKey: key, tokenHash: key, tokenCipher: key, expiresAt: d('2027-02-01') },
      },
    });
    const listing = await h.client.listing.create({
      data: { organizationId, unitId: h.unit.id, slug: 'a-home', showsAddress: false },
    });
    const home = async () => (await h.write(id))[0].letter.home;
    expect(await home()).toBe('2-bed apartment in Austin');
    await h.client.listing.update({ where: { id: listing.id }, data: { showsAddress: true } });
    expect(await home()).toBe('1 Test St, Unit 1');
  });

  check('declines, keeps the letter as it was and emails it', async (h) => {
    await saveRules(h.organizationId, rules, h.client);
    const { id: applicationGroupId } = await h.client.applicationGroup.create({
      data: { organizationId: h.organizationId, unitId: h.unit.id, status: 'REVIEW' },
    });
    const id = await h.apply({ applicationGroupId, applicantEmail: 'Elena@Example.test' });
    await h.report(id, { credit: 612 });
    const { channel, sent } = server();
    expect(await h.decline([id], overCredit, channel)).toEqual({
      mails: { sent: ['Elena Vargas'], test: false, problems: [] },
    });
    const row = await h.see(id);
    expect(row).toMatchObject({
      ...{ status: 'DECLINED', decisionReason: 'credit', decidedBy: 'manager', decidedAt: now },
      declineLetter: {
        ...{ to: 'Elena Vargas', reasons: ['credit'], short: { incomeTimes: null, credit: 650 } },
        ...{ company, score: { points: 612, ...score } },
      },
    });
    expect(
      await h.client.applicationGroup.findUnique({ where: { id: applicationGroupId } }),
    ).toMatchObject({ status: 'DECLINED' });
    const [message, ...more] = sent();
    expect(more).toEqual([]);
    expect(message).toMatchObject({
      ...{ recipient: 'elena@example.test', replyTo: 'morgan@example.test' },
      ...{ senderName: 'Harbor Homes LLC', subject: 'Your application for Test Oaks · Unit 1' },
    });
    for (const words of ['Credit score below 650', company.phone, 'Score: 612', score.factors[0]])
      expect(message.body).toContain(words);
    expect(await h.mails()).toMatchObject([
      { kind: 'DECLINE', eventKey: letterKey(id), status: 'ACCEPTED' },
    ]);

    // It is decided now, for everybody.
    await expect(h.decline([id], overCredit)).rejects.toThrow('decided already');
    await expect(h.write(id)).rejects.toThrow('decided already');
    await expect(h.choose(id)).rejects.toThrow('decided already');
    await expect(h.report(id)).rejects.toThrow('decided already');
  });

  check('says what is missing and leaves everything as it was', async (h) => {
    const id = await h.apply();
    await h.report(id, { credit: 612 });
    const { channel, send } = server();
    expect(await h.decline([id], { email: 'on' }, channel)).toEqual({
      problems: { reasons: 'Choose a reason.' },
    });
    expect(await h.decline([id], { reason: 'credit', company: 'on' }, channel)).toMatchObject({
      problems: { name: expect.any(String), factors: expect.any(String) },
    });
    expect(await h.see(id)).toMatchObject({
      ...{ status: 'REVIEW', decidedAt: null, declineLetter: null },
    });
    expect(send).not.toHaveBeenCalled();
  });

  check('remembers who makes the reports of a landlord', async (h) => {
    const [first, second, third] = [await h.apply(), await h.apply(), await h.apply()];
    for (const id of [first, second, third]) await h.report(id, { credit: 612 });
    await h.decline([first], overCredit);
    expect(await h.write(second)).toMatchObject([
      { asks: true, letter: { company, score: { low: 350, high: 850, factors: [] } } },
    ]);
    // The last one counts, also when the score of the one after it wasn't why.
    const other = { ...company, name: 'Harbor Reports' };
    await decline(
      h.sender,
      [second],
      form({ reason: 'references', company: 'on', ...other }),
      OFF,
      { client: h.client, now: new Date(now.getTime() + 60_000) },
    );
    expect(await h.write(third)).toMatchObject([
      { asks: true, letter: { company: other, score: { low: 350, high: 850 } } },
    ]);
    // Nobody whose report no company made takes that away again.
    await decline(h.sender, [third], form({ reason: 'credit' }), OFF, {
      client: h.client,
      now: new Date(now.getTime() + 120_000),
    });
    const fourth = await h.apply();
    await h.report(fourth, { credit: 612 });
    expect(await h.write(fourth)).toMatchObject([
      { letter: { company: other, score: { low: 350 } } },
    ]);
    // Nor is it named to somebody on whom there is no report.
    expect(await h.write(await h.apply())).toMatchObject([
      { asks: false, letter: { company: null, score: null } },
    ]);

    // Another landlord hears nothing of it.
    const elsewhere = await landlord(h.client);
    const id = await elsewhere.apply();
    await elsewhere.report(id, { credit: 612 });
    expect(await elsewhere.write(id)).toMatchObject([
      { letter: { company: null, score: { low: 300, high: 850 } } },
    ]);
  });

  check('takes the company from a report that names it', async (h) => {
    const id = await h.apply();
    await h.report(id, { credit: 612 });
    await h.client.screeningReport.updateMany({
      where: { applicationId: id },
      data: { summary: { creditScore: 612, company, score } },
    });
    expect(await h.write(id)).toMatchObject([
      { asks: false, letter: { company, score: { points: 612, ...score } } },
    ]);
    await h.decline([id], { ...overCredit, name: 'Somebody else' });
    expect(letterOf((await h.see(id)).declineLetter)).toMatchObject({ company });
  });

  check('uses the day of the report for its score, not the day it is read', async (h) => {
    const id = await h.apply();
    await h.report(id, { credit: 590 }, new Date('2026-12-20T10:00:00.000Z'));
    await h.report(id, { credit: 612 }, new Date('2026-12-22T10:00:00.000Z'));
    expect((await h.write(id))[0].letter.score).toMatchObject({ points: 612, on: '2026-12-22' });
    // Nine in the evening of that day in Chicago.
    const { client, sender } = h;
    await client.screeningReport.updateMany({
      where: { applicationId: id, completedAt: new Date('2026-12-22T10:00:00.000Z') },
      data: { completedAt: new Date('2026-12-23T03:00:00.000Z') },
    });
    const options = { client, now, zone: 'America/Chicago' };
    const [{ letter }] = await declining(sender.organizationId, [id], options);
    expect(letter.score).toMatchObject({ points: 612, on: '2026-12-22' });
  });

  check('declines somebody who hasn’t been screened', async (h) => {
    const ids = await Promise.all([h.apply(), h.apply({ status: 'SCREENING' })]);
    for (const id of ids) {
      const { channel, sent } = server();
      expect(await h.decline([id], { reason: 'incomplete', email: 'on' }, channel)).toMatchObject({
        mails: { problems: [] },
      });
      expect(await h.see(id)).toMatchObject({
        ...{ status: 'DECLINED', decisionReason: 'incomplete' },
        declineLetter: { company: null, score: null },
      });
      expect(sent()[0].body).not.toContain('report');
    }
  });

  check('emails nobody unless it is wanted, and can do it later', async (h) => {
    const [quiet, off] = [await h.apply(), await h.apply()];
    const { channel, send, sent } = server();
    expect(await h.decline([quiet], { reason: 'date' }, channel)).toEqual({
      mails: { sent: [], test: false, problems: [] },
    });
    // It isn’t a problem that nothing can go out where nothing was asked for.
    expect(await h.decline([off], { reason: 'date' }, OFF)).toEqual({
      mails: { sent: [], test: false, problems: [] },
    });
    expect(send).not.toHaveBeenCalled();
    expect(await h.mails()).toEqual([]);

    expect(await h.again(quiet, OFF)).toMatchObject({ problems: ['Email isn’t set up.'] });
    // The company is called something else by now. The letter is still what it was.
    await h.client.organization.update({
      where: { id: h.organizationId },
      data: { name: 'Another name' },
    });
    expect(await h.again(quiet, channel)).toMatchObject({ sent: ['Elena Vargas'], problems: [] });
    expect(sent()).toMatchObject([{ senderName: 'Harbor Homes LLC' }]);
    // Once it is there, it doesn’t go out a second time.
    expect(await h.again(quiet, channel)).toMatchObject({ sent: ['Elena Vargas'] });
    expect(send).toHaveBeenCalledTimes(1);
  });

  check('stands by the decision when the email fails, and tries that again', async (h) => {
    const id = await h.apply();
    const { channel, send } = server();
    send.mockResolvedValueOnce({ status: 'FAILED', errorCode: 'INVALID_ADDRESS' });
    expect(await h.decline([id], { reason: 'rented', email: 'on' }, channel)).toMatchObject({
      mails: { sent: [], problems: [expect.stringContaining('Elena Vargas')] },
    });
    expect(await h.see(id)).toMatchObject({ status: 'DECLINED' });
    expect(await h.again(id, channel)).toMatchObject({ sent: ['Elena Vargas'], problems: [] });
    expect(await h.mails()).toMatchObject([{ status: 'ACCEPTED' }]);
  });

  check('keeps the email in a sandbox', async (h) => {
    const id = await h.apply();
    const send = vi.fn();
    const channel: MailChannel = {
      ...{ mode: 'sandbox', origin: 'http://localhost:3000' },
      transport: { name: 'mock', send },
    };
    expect(await h.decline([id], { reason: 'rented', email: 'on' }, channel)).toEqual({
      mails: { sent: ['Elena Vargas'], test: true, problems: [] },
    });
    expect(send).not.toHaveBeenCalled();
    expect(await h.mails()).toMatchObject([
      { status: 'RECORDED', html: expect.stringContaining('already been rented') },
    ]);
  });

  check('names whoever has no address to write to, and emails the others', async (h) => {
    const none = await h.apply({
      ...{ applicantEmail: 'none', appliedAt: new Date('2026-12-19T10:00:00.000Z') },
    });
    const other = await h.apply({ applicantName: 'Mei Lin' });
    expect(await h.decline([none, other], { reason: 'rented', email: 'on' })).toMatchObject({
      mails: { sent: ['Mei Lin'], problems: ['Elena Vargas has no email address.'] },
    });
    for (const id of [none, other]) expect((await h.see(id)).status).toBe('DECLINED');
  });

  check('tells everybody at once when the home is gone', async (h) => {
    await saveRules(h.organizationId, rules, h.client);
    const late = await h.apply({
      ...{ applicantName: 'Ivo Park', applicantEmail: 'ivo@example.test' },
      appliedAt: new Date('2026-12-21T10:00:00.000Z'),
    });
    const short = await h.apply({ applicantEmail: 'elena@example.test', monthlyIncome: '100' });
    const gone = await h.apply({ applicantName: 'Mei Lin' });
    await h.report(late, { credit: 612 });
    await h.sign(h.tenant.id);
    // Whatever else could be said about them, the home is what they are told about first.
    const letters = await h.write(late, short, gone);
    expect(letters.map(({ letter: { to, reasons } }) => [to, reasons])).toEqual(
      expect.arrayContaining([
        ['Elena Vargas', ['rented']],
        ['Mei Lin', ['rented']],
        ['Ivo Park', ['rented']],
      ]),
    );
    expect(letters.at(-1)!.letter.to).toBe('Ivo Park');
    await h.decline([gone], { reason: 'rented' });

    const { channel, sent } = server();
    const ids = [late, short, gone];
    // Only that is true of all of them.
    for (const reason of ['income', ['rented', 'income']])
      expect(await h.decline(ids, { ...overCredit, reason }, channel)).toEqual({
        problems: { reasons: 'Decline them one at a time.' },
      });
    // One of them was told in the meantime: they aren't told again.
    expect(await h.decline(ids, { ...overCredit, reason: 'rented' }, channel)).toEqual({
      mails: { sent: ['Elena Vargas', 'Ivo Park'], test: false, problems: [] },
    });
    const [elena, ivo] = sent();
    expect(elena).toMatchObject({ recipient: 'elena@example.test' });
    expect(elena.body).not.toContain('The report');
    expect(ivo).toMatchObject({ recipient: 'ivo@example.test' });
    // A report was there when it was decided. Its score had no part in it.
    expect(ivo.body).toContain(company.address);
    expect(ivo.body).not.toContain('612');
    expect((await h.see(late)).decisionReason).toBe('rented');
  });

  check('has a letter only for whoever was declined with one', async (h) => {
    const { channel, send } = server();
    const id = await h.apply();
    await expect(h.again(id, channel)).rejects.toThrow('no letter');
    await h.client.application.update({
      where: { id },
      data: { status: 'DECLINED', decisionReason: 'background-review' },
    });
    await expect(h.again(id, channel)).rejects.toThrow('no letter');
    await expect(h.again('nobody', channel)).rejects.toThrow('no letter');
    // Neither can another landlord send it.
    const other = await h.apply();
    await h.decline([other], { reason: 'rented' });
    const elsewhere = await landlord(h.client);
    await expect(elsewhere.again(other, channel)).rejects.toThrow('no letter');
    await expect(elsewhere.write(await h.apply())).rejects.toThrow('decided already');
    expect(send).not.toHaveBeenCalled();
  });

  check(
    'writes the notice of Washington there',
    async (h) => {
      const id = await h.apply();
      const { channel, sent } = server();
      await h.decline([id], { reason: 'references', email: 'on' }, channel);
      expect(sent()[0].body).toContain(
        'Information received from previous rental history or reference',
      );
    },
    { state: 'WA' },
  );

  it('lets only one of two decide at the same time', async () => {
    const made: string[] = [];
    try {
      const h = await landlord(database);
      made.push(h.organizationId);
      for (let round = 0; round < 4; round += 1) {
        const id = await h.apply();
        await recordReport(
          h.actor,
          id,
          { income: null, credit: 742, background: null, evictions: null, agreed: true },
          { client: database, now },
        );
        const { channel, send } = server();
        const refused = 'This application has been decided already.';
        const answers = await Promise.allSettled([
          chooseApplicant(h.actor, id, true, { client: database, now }),
          h.decline([id], { reason: 'rented', email: 'on' }, channel),
          h.decline([id], { reason: 'date', email: 'on' }, channel),
        ]);
        const [chosen, ...declines] = answers.map(({ status }) => status === 'fulfilled');
        expect([chosen, ...declines].filter(Boolean)).toHaveLength(1);
        for (const answer of answers)
          if (answer.status === 'rejected') expect(answer.reason.message).toBe(refused);
        expect((await h.see(id)).status).toBe(chosen ? 'APPROVED' : 'DECLINED');
        expect(send).toHaveBeenCalledTimes(chosen ? 0 : 1);
      }
    } finally {
      await database.organization.deleteMany({ where: { id: { in: made } } });
    }
  }, 30_000);
});
