import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { connect } from '@/lib/db/connect';
import { renewalDraft } from '@/lib/lease-create/start';
import { addExtra } from '@/lib/leases/extras';
import { answerOffer, offersOn, remindOffer, sendOffer, withdrawOffer } from '@/lib/leasing/offers';
import type { OpenChannel } from '@/lib/mail/channel';
import { newId } from '@/lib/new-id';
import type { TransportMessage, TransportResult } from '@/lib/notifications/reminder-transport';
import { loadTenantHome } from '@/lib/tenant-portal';
import { createLandlord, d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';
import { inside, whileOpen } from './while-open';

const NOW = new Date('2026-12-24T15:00:00.000Z');
const LATER = new Date('2026-12-27T15:00:00.000Z');
const origin = 'https://rentals.example';
/** A mail server that answers the same to everything, and remembers what it was given. */
const server = (result: TransportResult) => {
  const send = vi.fn<(message: TransportMessage) => Promise<TransportResult>>(async () => result);
  const channel: OpenChannel = { mode: 'live', origin, transport: { name: 'smtp', send } };
  return { channel, send };
};

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('renewal offers', () => {
  const database = connect();
  let client = database;
  const check = (name: string, run: () => Promise<void>) =>
    it(
      name,
      () =>
        rolledBack(database, async (inner) => {
          client = inner;
          await run();
        }),
      30_000,
    );
  afterAll(() => database.$disconnect());

  /** A lease until the end of February for Naomi, who has a login, and Ben, who has none. */
  async function ending() {
    const landlord = await createLandlord(client, NOW);
    const { organizationId } = landlord;
    const suffix = randomUUID().slice(0, 8);
    const user = await client.user.create({
      data: {
        organizationId,
        role: 'TENANT',
        name: 'Naomi Ito',
        email: `naomi-${suffix}@example.test`,
        passwordHash: 'scrypt$hash',
      },
    });
    const naomi = await client.tenant.create({
      data: { organizationId, name: 'Naomi Ito', email: user.email, userId: user.id },
    });
    const ben = await client.tenant.create({
      data: { organizationId, name: 'Ben Ito', email: `ben-${suffix}@example.test` },
    });
    const lease = await landlord.lease({
      startDate: d('2026-03-01'),
      endDate: d('2027-02-28'),
      term: 'FIXED',
      monthlyRent: '1420.00',
      tenantId: naomi.id,
    });
    await client.leaseTenant.create({
      data: { organizationId, leaseId: lease.id, tenantId: ben.id },
    });
    const sender = {
      organizationId,
      subjectId: 'manager',
      name: 'Morgan',
      email: 'morgan@example.test',
    };
    const offer = async () => (await offersOn(organizationId, [lease.id], client)).get(lease.id);
    const tenant = (tenantId: string, name = 'Naomi Ito') =>
      ({ role: 'TENANT', organizationId, subjectId: 'login', name, tenantId }) as const;
    return {
      ...landlord,
      sender,
      manager: { ...sender, role: 'MANAGER' as const },
      naomi,
      ben,
      tenant,
      leaseId: lease.id,
      offer,
      send: (rent: string, until: string, channel = server({ status: 'ACCEPTED' }).channel) =>
        sendOffer(sender, lease.id, { rent, until, email: true }, channel, { client, now: NOW }),
      notes: async () =>
        (await notesOn(client, { leaseId: lease.id, kind: 'NOTE' })).map(({ message }) => message),
    };
  }

  check('reaches everybody on the lease, and leads to the lease they agreed to', async () => {
    const h = await ending();
    const { channel, send } = server({ status: 'ACCEPTED' });
    expect(await h.send('1,465', '2028-02-28', channel)).toEqual({
      sent: ['Naomi Ito', 'Ben Ito'],
      test: false,
      problems: [],
    });
    const [toNaomi, toBen] = send.mock.calls.map(([message]) => message);
    expect(toNaomi.body).toContain('$1,465');
    expect(toNaomi.body).toContain(`${origin}/home#offer`);
    // Ben can't sign in, so nothing leads him to a page he can't open.
    expect(toBen.body).not.toContain(origin);
    expect(toBen.body).toContain('Reply to this email');
    expect(await h.offer()).toMatchObject({
      rentCents: 146500,
      until: '2028-02-28',
      sent: '2026-12-24',
      reminded: null,
      answer: null,
    });

    const { id } = (await h.offer())!;
    await answerOffer(h.tenant(h.naomi.id), id, 'AGREED', { client, now: LATER });
    expect(await h.offer()).toMatchObject({ answer: 'agreed', answered: '2026-12-27' });
    expect(await renewalDraft(h.organizationId, h.leaseId, client)).toMatchObject({
      startDate: '2027-03-01',
      monthlyRent: '1465.00',
      endOption: 'custom',
      customEndDate: '2028-02-28',
    });
    expect(await h.notes()).toEqual([
      'New lease offered: $1,465 a month until Feb 28, 2028',
      'Naomi Ito agreed to a new lease: $1,465 a month until Feb 28, 2028',
    ]);
  });

  check('says what is charged with the new rent, as it is with the one they have', async () => {
    const h = await ending();
    const add = (name: string, cents: number, until: string | null) =>
      addExtra(
        h.organizationId,
        h.leaseId,
        { id: newId(), name, cents, from: null, until },
        { client, now: NOW },
      );
    await add('Parking', 5_000, null);
    await add('Loyalty', -2_550, null);
    // Over by the time the new lease begins.
    await add('Storage', 1_000, '2027-02');
    const { channel, send } = server({ status: 'ACCEPTED' });
    await h.send('1465', '2028-02-29', channel);
    const { body } = send.mock.calls[0][0];
    expect(body).toContain('Monthly charges: Parking $50, Loyalty −$25.50');
    expect(body).toContain('$1,465 a month');
    expect(body).not.toContain('Storage');
    const { offer } = (await loadTenantHome(h.tenant(h.naomi.id), NOW, client))!;
    expect(offer).toMatchObject({
      ...{ rentCents: 146_500, nowCents: 142_000 },
      extras: [
        { name: 'Parking', cents: 5_000 },
        { name: 'Loyalty', cents: -2_550 },
      ],
    });
  });

  check('says what is wrong with the terms', async () => {
    const h = await ending();
    const refused = (rent: string, until: string) =>
      h.send(rent, until).then(
        () => null,
        ({ field, message }) => [field, message],
      );
    expect(await refused('', '2028-02-29')).toEqual(['rent', 'Enter the new rent.']);
    expect(await refused('0', '2028-02-29')).toEqual(['rent', 'Enter the new rent.']);
    expect(await refused('1465', '2027-03-01')).toEqual([
      'until',
      'Choose a day after Mar 1, 2027.',
    ]);
    expect(await refused('1465', 'some day')).toEqual(['until', 'Choose a day after Mar 1, 2027.']);
    expect(await h.offer()).toBeUndefined();
  });

  check('is reminded of once a day at most, until it is answered', async () => {
    const h = await ending();
    await h.send('1465', '2028-02-29');
    const { id } = (await h.offer())!;
    const { channel, send } = server({ status: 'ACCEPTED' });
    const remind = (now = LATER) => remindOffer(h.sender, id, channel, { client, now });
    expect((await remind()).sent).toEqual(['Naomi Ito', 'Ben Ito']);
    expect(send.mock.calls.map(([{ subject }]) => subject.split(' your lease')[0])).toEqual([
      ...['Reminder: renew', 'Reminder: renew'],
    ]);
    expect((await h.offer())!.reminded).toBe('2026-12-27');
    await answerOffer(h.manager, id, 'DECLINED', { client, now: LATER });
    await expect(remind()).rejects.toThrow('They have answered already');
  });

  check('stands even when its email could not be sent', async () => {
    const h = await ending();
    await client.tenant.update({ where: { id: h.ben.id }, data: { email: null } });
    const { channel } = server({ status: 'FAILED', errorCode: 'SMTP_UNREACHABLE' });
    const { sent, problems } = await h.send('1465', '2028-02-29', channel);
    expect(sent).toEqual([]);
    expect(problems).toEqual([
      'The email to Naomi Ito failed. The mail server can’t be reached.',
      'Ben Ito has no email address.',
    ]);
    expect(await h.offer()).toMatchObject({ answer: null });
    const off = { mode: 'off', reason: 'Email isn’t set up.' } as const;
    expect(
      await sendOffer(
        h.sender,
        h.leaseId,
        { rent: '1480', until: '2028-02-29', email: true },
        off,
        { client, now: LATER },
      ),
    ).toEqual({ sent: [], test: false, problems: ['Email isn’t set up.'] });
    expect(await h.offer()).toMatchObject({ rentCents: 148000, sent: '2026-12-27' });
  });

  check('is answered once by a tenant, and put right by a manager', async () => {
    const h = await ending();
    await h.send('1465', '2028-02-29');
    const { id } = (await h.offer())!;
    const stranger = await h.tenant('someone-else');
    await expect(answerOffer(stranger, id, 'AGREED', { client })).rejects.toThrow(
      'Offer not found',
    );
    await answerOffer(h.tenant(h.ben.id, 'Ben Ito'), id, 'DECLINED', { client, now: LATER });
    await expect(answerOffer(h.tenant(h.naomi.id), id, 'AGREED', { client })).rejects.toThrow(
      'has been answered',
    );
    await answerOffer(h.manager, id, 'AGREED', { client, now: LATER });
    expect((await h.offer())!.answer).toBe('agreed');
    expect((await h.notes()).slice(1)).toEqual([
      'Ben Ito turned down the new lease',
      'Naomi Ito and Ben Ito agreed to a new lease: $1,465 a month until Feb 29, 2028',
    ]);
  });

  check('is only written down when it was made in person', async () => {
    const h = await ending();
    const { channel, send } = server({ status: 'ACCEPTED' });
    const terms = { rent: '1465', until: '2028-02-29', email: false };
    expect(await sendOffer(h.sender, h.leaseId, terms, channel, { client, now: NOW })).toEqual({
      sent: [],
      test: false,
      problems: [],
    });
    expect(send).not.toHaveBeenCalled();
    expect(await h.offer()).toMatchObject({ rentCents: 146500, answer: null });
    expect(await h.notes()).toEqual(['New lease offered: $1,465 a month until Feb 29, 2028']);
  });

  check('can be answered again once a manager has undone the answer', async () => {
    const h = await ending();
    await h.send('1465', '2028-02-29');
    const { id } = (await h.offer())!;
    const say = (who: Parameters<typeof answerOffer>[0], ...rest: ['AGREED' | null, object?]) =>
      answerOffer(who, id, rest[0], { client, now: LATER, ...rest[1] });
    await answerOffer(h.tenant(h.naomi.id), id, 'DECLINED', { client, now: LATER });
    const changed = { message: 'Their answer has changed in the meantime.' };
    // The manager had the offer before them when nobody had answered yet.
    await expect(say(h.manager, 'AGREED', { seen: null })).rejects.toMatchObject(changed);
    await expect(say(h.manager, null, { seen: 'AGREED' })).rejects.toMatchObject(changed);
    expect((await h.offer())!.answer).toBe('declined');
    await expect(say(h.tenant(h.naomi.id), null)).rejects.toThrow('has been answered');

    await say(h.manager, null, { seen: 'DECLINED' });
    expect(await h.offer()).toMatchObject({ answer: null, answered: null });
    expect(await client.renewalOffer.findUniqueOrThrow({ where: { id } })).toMatchObject({
      answeredAt: null,
      answeredById: null,
    });
    await say(h.tenant(h.ben.id, 'Ben Ito'), 'AGREED');
    // The manager was about to write down the same.
    await say(h.manager, 'AGREED', { seen: null });
    expect((await h.notes()).slice(1)).toEqual([
      'Naomi Ito turned down the new lease',
      'Answer to the new lease undone',
      'Ben Ito agreed to a new lease: $1,465 a month until Feb 29, 2028',
    ]);
  });

  check('counts no more once it is withdrawn, and neither does the one before it', async () => {
    const h = await ending();
    await h.send('1420', '2028-02-29');
    await sendOffer(
      ...([h.sender, h.leaseId, { rent: '1465', until: '2028-02-29', email: false }] as const),
      ...([server({ status: 'ACCEPTED' }).channel, { client, now: LATER }] as const),
    );
    const { id } = (await h.offer())!;
    await answerOffer(h.tenant(h.naomi.id), id, 'AGREED', { client, now: LATER });
    const { channel, send } = server({ status: 'ACCEPTED' });
    const back = (seen: 'AGREED' | null, email = true, sender = h.sender) =>
      withdrawOffer(sender, id, { seen, email }, channel, { client, now: LATER });
    await expect(back(null)).rejects.toMatchObject({
      message: 'Their answer has changed in the meantime.',
    });
    await expect(back('AGREED', true, { ...h.sender, organizationId: 'x' })).rejects.toMatchObject({
      message: 'Offer not found.',
    });
    expect((await h.offer())!.answer).toBe('agreed');
    expect(send).not.toHaveBeenCalled();

    expect(await back('AGREED')).toEqual({
      sent: ['Naomi Ito', 'Ben Ito'],
      test: false,
      problems: [],
    });
    const [[toNaomi]] = send.mock.calls;
    expect(toNaomi.subject).toBe('Offer withdrawn: new lease for Maple Court · Unit 101');
    expect(toNaomi).toMatchObject({ senderName: expect.any(String), replyTo: h.sender.email });
    for (const words of [
      'Morgan has withdrawn the offer of this new lease. Your lease ends Feb 28, 2027.',
      'Reply to this email if you have any questions.',
      '$1,465 a month',
    ])
      expect(toNaomi.body).toContain(words);
    // Nothing leads to an offer that is gone.
    expect(toNaomi.body).not.toContain(origin);
    expect(await h.offer()).toBeUndefined();
    expect((await loadTenantHome(h.tenant(h.naomi.id), LATER, client))!.offer).toBeNull();
    // The lease they agreed to isn't written by itself any more.
    expect(await renewalDraft(h.organizationId, h.leaseId, client)).toMatchObject({
      monthlyRent: '1420',
    });
    const gone = { message: 'This offer was withdrawn.' };
    const tenant = h.tenant(h.naomi.id);
    await expect(answerOffer(tenant, id, 'AGREED', { client })).rejects.toMatchObject(gone);
    await expect(remindOffer(h.sender, id, channel, { client, now: LATER })).rejects.toMatchObject(
      gone,
    );
    await expect(back('AGREED')).rejects.toMatchObject(gone);
    expect(send).toHaveBeenCalledTimes(2);
    expect((await h.notes()).at(-1)).toBe(
      'Offer of a new lease withdrawn: $1,465 a month until Feb 29, 2028',
    );
    await h.send('1450', '2028-02-29');
    // By the clock of these tests it was sent before the other one.
    await client.renewalOffer.updateMany({
      where: { leaseId: h.leaseId, monthlyRent: 1450 },
      data: { sentAt: new Date('2026-12-28T15:00:00.000Z') },
    });
    expect(await h.offer()).toMatchObject({ rentCents: 145000, answer: null });
  });

  check('is withdrawn without a word where the manager wants that', async () => {
    const h = await ending();
    const { channel, send } = server({ status: 'ACCEPTED' });
    const back = async (email: boolean) => {
      await h.send('1465', '2028-02-29', channel);
      const { id } = (await h.offer())!;
      send.mockClear();
      const how = { seen: null, email };
      return withdrawOffer(h.sender, id, how, channel, { client, now: LATER });
    };
    expect(await back(false)).toEqual({ sent: [], test: false, problems: [] });
    expect(send).not.toHaveBeenCalled();
    expect(await h.offer()).toBeUndefined();
    await client.renewalOffer.updateMany({
      where: { leaseId: h.leaseId },
      data: { sentAt: new Date('2026-12-23T15:00:00.000Z') },
    });
    // Whoever was emailed about it is emailed again.
    expect((await back(true)).sent).toEqual(['Naomi Ito', 'Ben Ito']);
    expect(send).toHaveBeenCalledTimes(2);
  });

  check('is not withdrawn once they leave or the next lease is set up', async () => {
    const h = await ending();
    await h.send('1465', '2028-02-29');
    const { id } = (await h.offer())!;
    const { channel, send } = server({ status: 'ACCEPTED' });
    const back = () =>
      withdrawOffer(h.sender, id, { seen: null, email: true }, channel, { client, now: LATER });
    const change = (data: object) => client.lease.update({ where: { id: h.leaseId }, data });
    await change({ moveOutDate: d('2027-02-28') });
    await expect(back()).rejects.toMatchObject({ message: 'These tenants are moving out.' });
    const { unitId } = await change({ moveOutDate: null });
    await h.lease({
      ...{ unitId, tenantId: h.naomi.id, term: 'FIXED' },
      ...{ startDate: d('2027-03-01'), endDate: d('2028-02-29') },
    });
    await expect(back()).rejects.toMatchObject({ message: 'The next lease is set up already.' });
    expect(send).not.toHaveBeenCalled();
    expect(await h.offer()).toMatchObject({ rentCents: 146500 });
  });

  it('is not withdrawn over an answer that comes in at the same moment', async () => {
    client = database;
    const h = await ending();
    const { organizationId } = h;
    try {
      await h.send('1465', '2028-02-29');
      const { id } = (await h.offer())!;
      const { channel } = server({ status: 'ACCEPTED' });
      const back = () =>
        withdrawOffer(h.sender, id, { seen: null, email: false }, channel, { client, now: LATER });
      const said = await whileOpen(
        client,
        (tx) => answerOffer(h.tenant(h.naomi.id), id, 'AGREED', { client: inside(tx), now: LATER }),
        () =>
          back().then(
            () => 'withdrawn',
            ({ message }) => message,
          ),
      );
      expect(said).toBe('Their answer has changed in the meantime.');
      expect((await h.offer())!.answer).toBe('agreed');
    } finally {
      const where = { organizationId };
      await client.emailDelivery.deleteMany({ where });
      await client.lease.deleteMany({ where });
      await client.tenant.deleteMany({ where });
      await client.user.deleteMany({ where: { ...where, role: 'TENANT' } });
      await client.property.deleteMany({ where });
      await client.organization.delete({ where: { id: organizationId } });
    }
  }, 30_000);

  check('is on the tenants’ home page until the next lease is set up', async () => {
    const h = await ending();
    const seen = async (tenantId = h.naomi.id) =>
      (await loadTenantHome(h.tenant(tenantId), NOW, client))!.offer;
    expect(await seen()).toBeNull();
    await h.send('1465', '2028-02-29');
    const { id } = (await h.offer())!;
    const offer = {
      ...{ id, rentCents: 146500, nowCents: 142000, from: '2027-03-01', until: '2028-02-29' },
      ...{ otherwise: 'Your lease ends Feb 28, 2027.', answer: null, answered: null },
      extras: [],
    };
    expect(await seen()).toEqual(offer);
    await answerOffer(h.tenant(h.naomi.id), id, 'AGREED', { client, now: LATER });
    // What one of them said counts for both.
    expect(await seen(h.ben.id)).toEqual({ ...offer, answer: 'agreed', answered: '2026-12-27' });

    const change = (data: object) => client.lease.update({ where: { id: h.leaseId }, data });
    await change({ term: 'FIXED_THEN_MONTHLY' });
    expect((await seen())!.otherwise).toBe('Your lease goes on month to month.');
    await change({ moveOutDate: d('2027-02-28') });
    expect(await seen()).toBeNull();
    const { unitId } = await change({ moveOutDate: null });
    await h.lease({
      ...{ unitId, tenantId: h.naomi.id, term: 'FIXED' },
      ...{ startDate: d('2027-03-01'), endDate: d('2028-02-29') },
    });
    expect(await seen()).toBeNull();
  });

  check('takes the place of the one before it', async () => {
    const h = await ending();
    await h.send('1465', '2028-02-29');
    const first = (await h.offer())!;
    await sendOffer(
      h.sender,
      h.leaseId,
      { rent: '1450', until: '2028-02-29', email: true },
      server({ status: 'ACCEPTED' }).channel,
      { client, now: LATER },
    );
    expect(await h.offer()).toMatchObject({ rentCents: 145000 });
    await expect(answerOffer(h.manager, first.id, 'AGREED', { client })).rejects.toThrow(
      'There is a newer offer',
    );
  });

  check('is not made to tenants who leave, or once the next lease is set up', async () => {
    const h = await ending();
    await client.lease.update({
      where: { id: h.leaseId },
      data: { moveOutDate: d('2027-02-28') },
    });
    await expect(h.send('1465', '2028-02-29')).rejects.toThrow('moving out');
    await client.lease.update({ where: { id: h.leaseId }, data: { moveOutDate: null } });
    const { unitId } = await client.lease.findUniqueOrThrow({ where: { id: h.leaseId } });
    await h.lease({
      unitId,
      tenantId: h.naomi.id,
      startDate: d('2027-03-01'),
      endDate: d('2028-02-29'),
      term: 'FIXED',
    });
    await expect(h.send('1465', '2028-02-29')).rejects.toThrow('set up already');
    await expect(
      sendOffer(
        { ...h.sender, organizationId: 'another' },
        h.leaseId,
        { rent: '1465', until: '2028-02-29', email: true },
        server({ status: 'ACCEPTED' }).channel,
        { client, now: NOW },
      ),
    ).rejects.toThrow('This lease is over');
  });
});
