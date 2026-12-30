import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { connect } from '@/lib/db/connect';
import type { OpenChannel } from '@/lib/mail/channel';
import { countNotices, listNotices, noticeTrouble } from '@/lib/notifications/history';
import type { NoticeKind } from '@/lib/notifications/kinds';
import { emailNotices, setEmailNotices } from '@/lib/notifications/preference';
import type { TransportMessage, TransportResult } from '@/lib/notifications/reminder-transport';
import { sendNotices, UNDO_MS } from '@/lib/notifications/run';
import { noticeSettings, organizationsWithNotices, setNotice } from '@/lib/notifications/settings';
import { rolledBack } from './rolled-back';

const day = (value: string) => new Date(`${value}T00:00:00Z`);
/** The time of day these go out. */
const at = (value: string) => new Date(`${value}T16:00:00Z`);
const origin = 'https://rentals.example';
const sandbox: OpenChannel = {
  mode: 'sandbox',
  origin,
  transport: { name: 'mock', send: vi.fn() },
};
/** A mail server that takes everything, unless it is told what to answer. */
function server(answer: (message: TransportMessage) => TransportResult = () => accepted) {
  const send = vi.fn(async (message: TransportMessage) => answer(message));
  const channel = { mode: 'live', origin, transport: { name: 'smtp', send } } as const;
  return { channel, to: () => send.mock.calls.map(([{ recipient }]) => recipient), send };
}
const accepted: TransportResult = { status: 'ACCEPTED' };
const failed = (errorCode: string): TransportResult => ({ status: 'FAILED', errorCode });

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('emails that go out by themselves', () => {
  const database = connect();
  const organizations: string[] = [];
  afterAll(async () => {
    const mine = { organizationId: { in: organizations } };
    await database.paymentReminderAttempt.deleteMany({ where: mine });
    await database.paymentReminderPreview.deleteMany({ where: mine });
    await database.organization.deleteMany({ where: { id: { in: organizations } } });
    await database.$disconnect();
  });

  /** A landlord with one building, who turned on what is asked for in the middle of November. */
  async function landlord(on: NoticeKind[], client = database) {
    const organizationId = `notices-${randomUUID()}`;
    if (client === database) organizations.push(organizationId);
    await client.organization.create({ data: { id: organizationId, name: 'Harbor Homes' } });
    const user = (name: string, role: 'MANAGER' | 'HELPER' | 'TENANT', over = {}) =>
      client.user.create({
        data: {
          organizationId,
          name,
          role,
          email: `${name.toLowerCase()}-${organizationId}@example.test`,
          passwordHash: 'scrypt$hash',
          ...over,
        },
      });
    const first = await user('First', 'MANAGER');
    const jordan = await user('Jordan', 'MANAGER');
    const property = await client.property.create({
      data: {
        organizationId,
        name: 'Maple Court',
        type: 'MULTI_UNIT',
        street: '1 Maple St',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
      },
    });
    const turn = (kind: NoticeKind, state: boolean, now = at('2026-11-15'), by = jordan) =>
      setNotice({ organizationId, subjectId: by.id }, kind, state, { client, now });
    for (const kind of on) await turn(kind, true);

    const tenant = async (
      name: string,
      { login = true, ...over }: { login?: boolean; emailRemindersEnabled?: boolean } = {},
    ) => {
      const account = login ? await user(name, 'TENANT') : null;
      return client.tenant.create({
        data: {
          organizationId,
          name,
          email: `${name.toLowerCase()}-${organizationId}@example.test`,
          userId: account?.id,
          ...over,
        },
      });
    };
    type Tenant = Awaited<ReturnType<typeof tenant>>;
    let homes = 100;
    /** A lease from January 2026 to the end of 2027 with rent of $1,850 on the 1st. */
    const lease = async (tenants: Tenant[], { unitId, ...over }: Record<string, unknown> = {}) => {
      const home =
        unitId ??
        (
          await client.unit.create({
            data: { organizationId, propertyId: property.id, number: String((homes += 1)) },
          })
        ).id;
      return client.lease.create({
        data: {
          organizationId,
          unitId: home as string,
          startDate: day('2026-01-01'),
          endDate: day('2027-12-31'),
          monthlyRent: '1850.00',
          deposit: '0',
          graceDays: 5,
          status: 'ACTIVE',
          tenants: {
            create: tenants.map(({ id }, index) => ({ tenantId: id, isPrimary: index === 0 })),
          },
          ...over,
        },
      });
    };
    const run = (now: Date, channel: OpenChannel = sandbox) =>
      sendNotices(organizationId, channel, { client, now });
    const sent = async (kind?: NoticeKind) =>
      client.emailDelivery.findMany({
        where: { organizationId, ...(kind ? { kind } : {}) },
        orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
      });
    return {
      organizationId,
      client,
      user,
      turn,
      first,
      jordan,
      property,
      tenant,
      lease,
      run,
      sent,
    };
  }

  it('are off until somebody turns them on, one by one', async () => {
    const h = await landlord([]);
    await h.lease([await h.tenant('Alex')]);
    expect(await h.run(at('2026-12-29'))).toEqual({ considered: 0, sent: 0 });
    expect(await organizationsWithNotices(database)).not.toContain(h.organizationId);

    await h.turn('LEASE_RENEWAL', true);
    expect(await h.run(at('2026-12-29'))).toEqual({ considered: 0, sent: 0 });
    // Pressed at once, neither gets lost, and turning one on twice changes nothing.
    await Promise.all([
      h.turn('RENT_DUE', true, at('2026-12-20')),
      h.turn('REPAIR_UPDATE', true, at('2026-12-20')),
    ]);
    await h.turn('RENT_DUE', true, at('2026-12-25'), h.first);
    expect(await noticeSettings(h.organizationId, database)).toEqual({
      LEASE_RENEWAL: { since: at('2026-11-15'), by: h.jordan.id },
      RENT_DUE: { since: at('2026-12-20'), by: h.jordan.id },
      REPAIR_UPDATE: { since: at('2026-12-20'), by: h.jordan.id },
    });
    expect(await organizationsWithNotices(database)).toContain(h.organizationId);
    expect((await h.run(at('2026-12-29'))).sent).toBe(1);

    await h.turn('RENT_DUE', false);
    expect(await noticeSettings(h.organizationId, database)).not.toHaveProperty('RENT_DUE');
  });

  it('keep the other settings of the same row', async () => {
    const h = await landlord([]);
    const key = { organizationId: h.organizationId, kind: 'EMAIL', provider: 'settings' } as const;
    await database.providerConnection.create({ data: { ...key, settings: { mode: 'sandbox' } } });
    await h.turn('RENT_DUE', true);
    const { settings, status } = await database.providerConnection.findFirstOrThrow({ where: key });
    expect(settings).toMatchObject({ mode: 'sandbox', notices: { RENT_DUE: {} } });
    // It is no mail server that somebody connected.
    expect(status).toBe('DISCONNECTED');
  });

  it('announce rent once to everybody on the lease', async () => {
    const h = await landlord(['RENT_DUE']);
    const [alex, sam] = [await h.tenant('Alex'), await h.tenant('Sam', { login: false })];
    const { id } = await h.lease([alex, sam], { rentDueDay: 15 });
    expect((await h.run(at('2027-01-11'))).sent).toBe(0);
    // Two servers that look at the same moment.
    await Promise.all([h.run(at('2027-01-12')), h.run(at('2027-01-12'))]);
    expect(await h.run(at('2027-01-13'))).toEqual({ considered: 0, sent: 0 });

    const mails = await h.sent();
    expect(mails.map(({ recipient }) => recipient).sort()).toEqual([alex.email, sam.email].sort());
    const [forAlex, forSam] = [alex, sam].map(({ email }) =>
      mails.find(({ recipient }) => recipient === email)!,
    );
    expect(forAlex).toMatchObject({
      kind: 'RENT_DUE',
      eventKey: `rent_due:rent:${id}:2027-01`,
      status: 'RECORDED',
    });
    expect(forAlex.subject).toMatch(/^Rent for Maple Court · .+ is due January 15$/);
    expect(forAlex.body).toContain('To pay: $1,850');
    expect(forAlex.body).toContain(`Pay rent:\n${origin}/pay`);
    // Sam has no login to pay with.
    expect(forSam.body).toContain('Hello Sam,');
    expect(forSam.body).not.toContain(origin);
    // The next month is a new email.
    expect((await h.run(at('2027-02-12'))).sent).toBe(2);
  });

  it('announce late rent with all that is overdue, once, and not before it is late', async () => {
    const h = await landlord(['RENT_LATE']);
    const alex = await h.tenant('Alex');
    const { id } = await h.lease([alex]);
    // The first look in January adds its rent.
    expect((await h.run(at('2027-01-01'))).sent).toBe(0);
    await database.charge.create({
      data: {
        organizationId: h.organizationId,
        leaseId: id,
        kind: 'OTHER',
        amount: '50.00',
        dueDate: day('2027-01-02'),
      },
    });
    expect((await h.run(at('2027-01-06'))).sent).toBe(0);
    expect((await h.run(at('2027-01-07'))).sent).toBe(1);
    expect((await h.run(at('2027-01-20'))).sent).toBe(0);
    const [mail] = await h.sent();
    expect(mail.body).toContain(
      'It was due on January 1, and $1,900 is unpaid, including earlier charges and fees.',
    );
    await database.payment.create({
      data: {
        organizationId: h.organizationId,
        leaseId: id,
        amount: '1900.00',
        status: 'PENDING',
        providerReference: `pending-${id}`,
        createdAt: at('2027-01-21'),
      },
    });
    // February is late, too, and the transfer on its way pays for the rest.
    await h.run(at('2027-02-01'));
    expect((await h.run(at('2027-02-07'))).sent).toBe(1);
    expect((await h.sent()).at(-1)!.body).toContain(
      'It was due on February 1, and $1,850 is unpaid.',
    );
  });

  it('leave late rent to a manager who has already reminded somebody of it', async () => {
    const h = await landlord(['RENT_LATE']);
    const [alex, sam] = [await h.tenant('Alex'), await h.tenant('Sam')];
    const { id, unitId } = await h.lease([alex, sam]);
    await h.run(at('2027-01-01'));
    const remind = async (
      recipient: string,
      status: 'ACCEPTED' | 'FAILED' | 'UNCERTAIN',
      createdAt: Date,
    ) => {
      const preview = await database.paymentReminderPreview.create({
        data: {
          organizationId: h.organizationId,
          managerId: h.jordan.id,
          leaseId: id,
          propertyId: h.property.id,
          unitId,
          channel: 'EMAIL',
          fingerprint: randomUUID(),
          snapshot: {},
          expiresAt: createdAt,
        },
      });
      await database.paymentReminderAttempt.create({
        data: {
          organizationId: h.organizationId,
          previewId: preview.id,
          tenantId: 'tenant',
          recipient,
          subject: 'Overdue',
          body: 'Overdue',
          provider: 'smtp',
          status,
          createdAt,
        },
      });
    };
    await remind(alex.email!, 'ACCEPTED', at('2027-01-08'));
    // One that failed did not reach Sam, nobody knows whether another one did, and one about
    // December says nothing about January.
    await remind(sam.email!, 'FAILED', at('2027-01-08'));
    await remind(sam.email!, 'UNCERTAIN', at('2027-01-08'));
    await remind(sam.email!, 'ACCEPTED', at('2027-01-03'));
    await h.run(at('2027-01-09'));
    expect((await h.sent()).map(({ recipient }) => recipient)).toEqual([sam.email]);
  });

  it('announce the end of a lease that nobody has followed up', async () => {
    const h = await landlord(['LEASE_RENEWAL']);
    const ends = { endDate: day('2027-01-31') };
    const plain = await h.lease([await h.tenant('Plain')], ends);
    await h.lease([await h.tenant('Goes')], { ...ends, term: 'FIXED_THEN_MONTHLY' });
    await h.lease([await h.tenant('Open')], { ...ends, term: 'MONTHLY' });
    await h.lease([await h.tenant('Moves')], { ...ends, noticeGivenAt: day('2026-12-30') });
    const old = await h.lease([await h.tenant('Renewed')], ends);
    await h.lease([], { unitId: old.unitId, startDate: day('2027-02-01') });

    expect((await h.run(at('2026-12-31'))).sent).toBe(0);
    expect((await h.run(at('2027-01-04'))).sent).toBe(2);
    expect((await h.run(at('2027-01-30'))).sent).toBe(0);
    const mails = await h.sent();
    expect(mails[0]).toMatchObject({
      eventKey: `lease-renewal:${plain.id}:2027-01-31`,
      kind: 'LEASE_RENEWAL',
    });
    expect(mails[0].body).toContain('Ends: January 31, 2027');
    expect(mails[0].body).not.toContain('month to month');
    expect(mails[1].body).toContain('Hello Goes,');
    expect(mails[1].body).toContain('Without a new lease, it goes on month to month.');
    // A new end is news again.
    await database.lease.update({ where: { id: plain.id }, data: { endDate: day('2027-02-10') } });
    expect((await h.run(at('2027-01-30'))).sent).toBe(1);
  });

  it('go to nobody who turned them off, and answers to the manager who turned them on', async () => {
    const h = await landlord(['RENT_DUE']);
    const alex = await h.tenant('Alex');
    const sam = await h.tenant('Sam');
    await h.lease([alex, sam]);
    await database.user.update({
      where: { id: sam.userId! },
      data: { emailNotificationsEnabled: false },
    });
    const mail = server();
    await h.run(at('2026-12-29'), mail.channel);
    expect(mail.to()).toEqual([alex.email]);
    expect(mail.send.mock.calls[0][0]).toMatchObject({
      senderName: 'Harbor Homes',
      replyTo: h.jordan.email,
    });
    // Jordan has left.
    await database.user.update({ where: { id: h.jordan.id }, data: { role: 'OWNER' } });
    await h.run(at('2027-01-29'), mail.channel);
    expect(mail.send.mock.lastCall![0].replyTo).toBe(h.first.email);
    // The company has an address of its own now.
    const office = 'office@harbor.example';
    await database.organization.update({
      where: { id: h.organizationId },
      data: { email: office },
    });
    await h.run(at('2027-02-26'), mail.channel);
    expect(mail.send.mock.calls.map(([{ replyTo }]) => replyTo)).toEqual([
      ...[h.jordan.email, h.first.email, office],
    ]);
  });

  it('can be turned off by a tenant, who stays signed in', async () => {
    const h = await landlord(['RENT_DUE']);
    const alex = await h.tenant('Alex');
    await h.lease([alex]);
    const me = { organizationId: h.organizationId, subjectId: alex.userId! };
    const stored = async () => {
      const { user, emailRemindersEnabled } = await database.tenant.findUniqueOrThrow({
        where: { id: alex.id },
        include: { user: true },
      });
      return { session: user!.updatedAt, reminders: emailRemindersEnabled };
    };
    const before = await stored();
    expect(await emailNotices(me, database)).toBe(true);
    await setEmailNotices(me, false, database);
    expect(await emailNotices(me, database)).toBe(false);
    // Any change of `updatedAt` ends every session of a login.
    expect(await stored()).toEqual({ session: before.session, reminders: false });
    expect((await h.run(at('2026-12-29'))).considered).toBe(0);

    // Somebody else's organization is out of reach.
    await setEmailNotices({ ...me, organizationId: 'another' }, true, database);
    expect(await emailNotices(me, database)).toBe(false);
    await setEmailNotices(me, true, database);
    expect((await stored()).reminders).toBe(true);
    expect((await h.run(at('2026-12-29'))).sent).toBe(1);
  });

  it('are listed with what became of them, and trouble is pointed out', async () => {
    const h = await landlord(['RENT_DUE']);
    const [alex, sam] = [await h.tenant('Alex'), await h.tenant('Sam')];
    await h.lease([alex]);
    await h.lease([sam]);
    const page = (skip = 0, take = 20) => listNotices(h.organizationId, { skip, take }, database);
    const trouble = (channel: Parameters<typeof noticeTrouble>[1]) =>
      noticeTrouble(h.organizationId, channel, database);
    expect(await page()).toEqual([]);

    // What an earlier version only noted down has nothing to look at.
    await database.emailDelivery.create({
      data: {
        organizationId: h.organizationId,
        eventKey: 'rent_due:earlier',
        kind: 'RENT_DUE',
        recipient: alex.email!,
        subject: 'Rent due soon',
        body: 'Hello',
      },
    });
    expect(await countNotices(h.organizationId, database)).toBe(0);

    const down = server(() => failed('SMTP_UNREACHABLE'));
    await h.run(at('2026-12-29'), down.channel);
    expect(await trouble(down.channel)).toBe('The mail server can’t be reached.');
    expect((await page())[0]).toMatchObject({
      kind: 'RENT_DUE',
      recipient: alex.email,
      tenant: { id: alex.id, name: 'Alex' },
      mail: { state: 'failed', problem: 'The mail server can’t be reached.' },
    });
    const up = server();
    await h.run(at('2026-12-30'), up.channel);
    expect(await trouble(up.channel)).toBeNull();
    expect(await trouble({ mode: 'off', reason: 'Email isn’t set up.' })).toBe(
      'Email isn’t set up.',
    );
    expect(await countNotices(h.organizationId, database)).toBe(2);
    // The latest first, a page at a time.
    const [latest] = await page(0, 1);
    const [other] = await page(1, 1);
    expect([latest.tenant?.name, other.tenant?.name].sort()).toEqual(['Alex', 'Sam']);
    expect(latest.mail.at >= other.mail.at).toBe(true);
    await database.tenant.update({ where: { id: sam.id }, data: { email: 'new@example.test' } });
    expect((await page()).find(({ recipient }) => recipient === sam.email)?.tenant).toBeNull();
  });

  it('name a tenant whose address was refused until it is put right', async () => {
    const h = await landlord(['RENT_DUE']);
    const people = [await h.tenant('Alex'), await h.tenant('Bo'), await h.tenant('Sam')];
    for (const tenant of people) await h.lease([tenant]);
    const [alex, bo] = people;
    const refuse = (...emails: (string | null)[]) =>
      server(({ recipient }) => (emails.includes(recipient) ? failed('SMTP_RECIPIENT') : accepted));
    const change = (id: string, email: string) =>
      database.tenant.update({ where: { id }, data: { email } });
    const picky = refuse(alex.email, bo.email);
    const trouble = (now?: Date) => noticeTrouble(h.organizationId, picky.channel, database, now);

    expect(await h.run(at('2026-12-29'), picky.channel)).toEqual({ considered: 3, sent: 1 });
    // It makes no difference which of them came last.
    expect(await trouble()).toBe('The emails to 2 tenants failed.');
    await change(bo.id, 'bo.new@example.test');
    expect(await trouble()).toBe('The email to Alex failed.');
    expect(await trouble(new Date(Date.now() + 32 * 86_400_000))).toBeNull();
    // The next email arrives: the address works after all.
    await h.run(at('2027-01-29'), server().channel);
    expect(await trouble()).toBeNull();
  });

  describe('when the mail server fails', () => {
    const three = async () => {
      const h = await landlord(['RENT_DUE']);
      const names = ['Ana', 'Ben', 'Cho'];
      const emails: string[] = [];
      for (const name of names) {
        const tenant = await h.tenant(name);
        await h.lease([tenant]);
        emails.push(tenant.email!);
      }
      return { ...h, emails };
    };
    const now = at('2026-12-29');

    it('stop at once and go on the next time', async () => {
      const h = await three();
      const down = server(() => failed('SMTP_UNREACHABLE'));
      expect(await h.run(now, down.channel)).toEqual({
        considered: 3,
        sent: 0,
        stopped: 'SMTP_UNREACHABLE',
      });
      expect(down.to()).toEqual([h.emails[0]]);
      const up = server();
      expect(await h.run(now, up.channel)).toEqual({ considered: 3, sent: 3 });
      expect(up.to().sort()).toEqual(h.emails);
      expect(await h.sent()).toHaveLength(3);
      expect(
        (await h.sent()).every(({ status, errorCode }) => status === 'ACCEPTED' && !errorCode),
      ).toBe(true);
      expect((await h.run(now, up.channel)).considered).toBe(0);
    });

    it('are not held up by one that it never takes', async () => {
      const h = await three();
      const [ana] = h.emails;
      const picky = server(({ recipient }) =>
        recipient === ana ? failed('SMTP_ERROR') : accepted,
      );
      expect(await h.run(now, picky.channel)).toEqual({ considered: 3, sent: 2 });
      expect(await h.run(now, picky.channel)).toEqual({ considered: 1, sent: 0 });
    });

    it('stop after three in a row, and let those which keep failing take turns', async () => {
      const h = await three();
      for (const name of ['Dee', 'Eve']) await h.lease([await h.tenant(name)]);
      const busy = server(() => failed('SMTP_ERROR'));
      const tried = async () => {
        const before = busy.to().length;
        const run = await h.run(now, busy.channel);
        expect(run).toEqual({ considered: 5, sent: 0, stopped: 'SMTP_ERROR' });
        return busy
          .to()
          .slice(before)
          .map((email) => email.split('-')[0]);
      };
      expect(await tried()).toEqual(['ana', 'ben', 'cho']);
      expect(await tried()).toEqual(['dee', 'eve', 'ana']);
      expect(await tried()).toEqual(['ben', 'cho', 'dee']);
    });

    it('skip an address it refuses and do not ask again', async () => {
      const h = await three();
      const [ana, ...others] = h.emails;
      const mail = server(({ recipient }) =>
        recipient === ana ? failed('SMTP_RECIPIENT') : accepted,
      );
      expect(await h.run(now, mail.channel)).toEqual({ considered: 3, sent: 2 });
      expect(await h.run(now, mail.channel)).toEqual({ considered: 0, sent: 0 });
      expect(mail.to()).toEqual([ana, ...others]);
    });

    it('never repeat one that may have arrived', async () => {
      const h = await three();
      const unsure = server(() => ({ status: 'UNCERTAIN', errorCode: 'SMTP_ERROR' }));
      expect(await h.run(now, unsure.channel)).toMatchObject({ sent: 0, stopped: 'SMTP_ERROR' });
      const up = server();
      expect(await h.run(now, up.channel)).toEqual({ considered: 2, sent: 2 });
      expect(up.to()).toEqual(h.emails.slice(1));
    });
  });

  it('go out after all when they were only kept in a sandbox, and are still true', async () => {
    const h = await landlord(['RENT_DUE']);
    const [alex, sam] = [await h.tenant('Alex'), await h.tenant('Sam')];
    await h.lease([alex]);
    const paying = await h.lease([sam]);
    expect(await h.run(at('2026-12-29'))).toEqual({ considered: 2, sent: 2 });
    expect(await h.run(at('2026-12-29'))).toEqual({ considered: 0, sent: 0 });
    await database.payment.create({
      data: {
        organizationId: h.organizationId,
        leaseId: paying.id,
        // December's and January's.
        amount: '3700.00',
        status: 'SUCCEEDED',
        providerReference: `early-${paying.id}`,
        paidAt: at('2026-12-29'),
      },
    });
    const mail = server();
    expect(await h.run(at('2026-12-30'), mail.channel)).toEqual({ considered: 1, sent: 1 });
    expect(mail.to()).toEqual([alex.email]);
    const [stored] = (await h.sent()).filter(({ recipient }) => recipient === alex.email);
    expect(stored).toMatchObject({ status: 'ACCEPTED', provider: 'smtp', html: null });
    expect((await h.run(at('2026-12-30'), mail.channel)).considered).toBe(0);
  });

  it('reach a tenant without a login, and stop once they have one and turn them off', async () => {
    const h = await landlord(['RENT_DUE']);
    const alex = await h.tenant('Alex', { login: false });
    await h.lease([alex]);
    expect((await h.run(at('2026-12-29'))).sent).toBe(1);
    const { id: userId } = await h.user('Login', 'TENANT');
    await database.tenant.update({ where: { id: alex.id }, data: { userId } });
    const choose = (on: boolean) =>
      setEmailNotices({ organizationId: h.organizationId, subjectId: userId }, on, database);
    await choose(false);
    expect((await h.run(at('2027-01-29'))).considered).toBe(0);
    await choose(true);
    expect((await h.run(at('2027-01-29'))).sent).toBe(1);
    // What they chose stays when the login they chose it with is gone.
    await choose(false);
    await database.tenant.update({ where: { id: alex.id }, data: { userId: null } });
    expect((await h.run(at('2027-02-26'))).considered).toBe(0);
  });

  it('are on again for applicants who became tenants and were never asked', () =>
    rolledBack(database, async (client) => {
      const h = await landlord([], client);
      const { unitId } = await h.lease([await h.tenant('Sam')]);
      const promoted = async (name: string, login: boolean) => {
        const tenant = await h.tenant(name, { login, emailRemindersEnabled: false });
        await client.application.create({
          data: {
            organizationId: h.organizationId,
            unitId,
            applicantName: name,
            applicantEmail: tenant.email!,
            status: 'APPROVED',
            promotedTenantId: tenant.id,
            promotedAt: new Date(),
            promotedBy: h.jordan.id,
          },
        });
        return tenant.id;
      };
      const neverAsked = await promoted('Alex', false);
      await promoted('Ana', true);
      await h.tenant('Omar', { login: false, emailRemindersEnabled: false });
      const off = () =>
        client.tenant.findMany({
          where: { organizationId: h.organizationId, emailRemindersEnabled: false },
          select: { name: true },
          orderBy: { name: 'asc' },
        });
      expect(await off()).toHaveLength(3);
      const file = 'prisma/migrations/20261223172000_applicant_reminders/migration.sql';
      await client.$executeRawUnsafe(readFileSync(file, 'utf8'));
      expect(await off()).toEqual([{ name: 'Ana' }, { name: 'Omar' }]);
      expect(
        (await client.tenant.findUniqueOrThrow({ where: { id: neverAsked } })).smsRemindersEnabled,
      ).toBe(false);
    }));

  it('point out trouble only while it lasts', async () => {
    const h = await landlord(['RENT_DUE']);
    const alex = await h.tenant('Alex');
    await h.lease([alex]);
    const down = server(() => failed('SMTP_UNREACHABLE'));
    await h.run(at('2026-12-29'), down.channel);
    const trouble = (now = new Date()) =>
      noticeTrouble(h.organizationId, down.channel, database, now);
    const days = (count: number) => new Date(Date.now() + count * 86_400_000);
    expect(await trouble(days(1))).toBe('The mail server can’t be reached.');
    expect(await trouble(days(3))).toBeNull();
    // A test email that arrives shows that the server is back.
    await database.emailDelivery.create({
      data: {
        organizationId: h.organizationId,
        eventKey: 'test:jordan',
        kind: 'TEST',
        recipient: h.jordan.email,
        subject: 'Test',
        body: 'Test',
        status: 'ACCEPTED',
      },
    });
    expect(await trouble()).toBeNull();
  });

  describe('about repairs', () => {
    async function leak(on: NoticeKind[] = ['REPAIR_UPDATE'], { whole = false } = {}) {
      const h = await landlord(on);
      const tenant = await h.tenant('Alex');
      const { unitId: home } = await h.lease([tenant]);
      const unitId = whole ? null : home;
      const request = await database.maintenanceRequest.create({
        data: {
          organizationId: h.organizationId,
          propertyId: h.property.id,
          unitId,
          title: 'Leaking tap',
          tenantId: tenant.id,
        },
      });
      let status = request.status;
      const change = async (to: typeof status, createdAt: Date, actorId = h.jordan.id) => {
        const event = await database.maintenanceEvent.create({
          data: {
            organizationId: h.organizationId,
            maintenanceRequestId: request.id,
            kind: 'STATUS_CHANGED',
            fromStatus: status,
            toStatus: to,
            actorId,
            createdAt,
          },
        });
        await database.maintenanceRequest.update({
          where: { id: request.id },
          data: { status: to, vendorName: 'Bright Plumbing' },
        });
        status = to;
        return event;
      };
      return { ...h, request, change, tenant };
    }
    const later = (date: Date, ms: number) => new Date(date.getTime() + ms);
    const noon = at('2026-12-29');

    it('leave when the time to put a slip right is over, and answers go to who did it', async () => {
      const h = await leak();
      const mail = server();
      const event = await h.change('ASSIGNED', noon, h.first.id);
      expect((await h.run(later(noon, UNDO_MS - 1), mail.channel)).considered).toBe(0);
      expect((await h.run(later(noon, UNDO_MS), mail.channel)).sent).toBe(1);
      expect((await h.run(later(noon, 2 * UNDO_MS), mail.channel)).considered).toBe(0);
      expect(mail.send.mock.calls[0][0]).toMatchObject({
        recipient: h.tenant.email,
        subject: 'Repair scheduled: Leaking tap',
        replyTo: h.first.email,
      });
      expect(mail.send.mock.calls[0][0].body).toContain(`/repairs#request-${h.request.id}`);
      expect((await h.sent())[0].eventKey).toBe(`repair-update:${event.id}`);
    });

    it('are answered by the helper who did it, for as long as repairs are their work', async () => {
      const h = await leak();
      const mail = server();
      const answered = () => mail.send.mock.lastCall![0].replyTo;
      const hank = await h.user('Hank', 'HELPER', { areas: ['REPAIRS'] });
      await h.change('ASSIGNED', noon, hank.id);
      await h.run(later(noon, UNDO_MS), mail.channel);
      expect(answered()).toBe(hank.email);
      // The books are Hank's work now: whoever turned the emails on answers.
      await h.client.user.update({ where: { id: hank.id }, data: { areas: ['MONEY'] } });
      await h.change('IN_PROGRESS', later(noon, 2 * UNDO_MS), hank.id);
      await h.run(later(noon, 3 * UNDO_MS), mail.channel);
      expect(answered()).toBe(h.jordan.email);
      // Jordan only finds tenants from now on, so it is whoever runs the company.
      await h.client.user.update({
        where: { id: h.jordan.id },
        data: { role: 'HELPER', areas: ['LEASING'] },
      });
      await h.change('DONE', later(noon, 4 * UNDO_MS), hank.id);
      await h.run(later(noon, 5 * UNDO_MS), mail.channel);
      expect(answered()).toBe(h.first.email);
      expect(mail.send).toHaveBeenCalledTimes(3);
    });

    it('say only where it stands, and nothing about a slip', async () => {
      const h = await leak();
      const mail = server();
      await h.change('ASSIGNED', noon);
      await h.change('IN_PROGRESS', later(noon, 1_000));
      await h.run(later(noon, 5 * UNDO_MS), mail.channel);
      await h.change('DONE', later(noon, 6 * UNDO_MS));
      await h.change('IN_PROGRESS', later(noon, 6 * UNDO_MS + 9_000));
      await h.run(later(noon, 9 * UNDO_MS), mail.channel);
      expect(mail.send.mock.calls.map(([{ subject }]) => subject)).toEqual([
        'Repair in progress: Leaking tap',
      ]);
    });

    it('are kept at once in a sandbox', async () => {
      const h = await leak();
      await h.change('DONE', noon);
      expect((await h.run(noon)).sent).toBe(1);
    });

    it('leave out what is old or happened before they were turned on', async () => {
      const h = await leak([]);
      await h.change('ASSIGNED', at('2026-12-28'));
      await h.turn('REPAIR_UPDATE', true, noon);
      expect((await h.run(noon)).considered).toBe(0);
      await h.change('DONE', later(noon, 1));
      expect((await h.run(at('2027-01-02'))).considered).toBe(0);
      expect((await h.run(at('2026-12-31'))).sent).toBe(1);
    });

    it('do not reach somebody who has moved out', async () => {
      const h = await leak();
      await h.change('ASSIGNED', noon);
      await database.lease.updateMany({
        where: { organizationId: h.organizationId },
        data: { status: 'ENDED', moveOutDate: day('2026-12-29') },
      });
      // They rent another home of the same landlord by now.
      await h.lease([h.tenant]);
      expect((await h.run(noon)).considered).toBe(0);
    });

    it('are about all of a building, too, for as long as they live in it', async () => {
      const h = await leak(['REPAIR_UPDATE'], { whole: true });
      const mail = server();
      await h.change('ASSIGNED', noon);
      await h.run(later(noon, UNDO_MS), mail.channel);
      expect(mail.send.mock.calls[0][0]).toMatchObject({
        ...{ recipient: h.tenant.email, subject: 'Repair scheduled: Leaking tap' },
      });
      const { body } = mail.send.mock.calls[0][0];
      expect(body).toContain(h.property.name);
      expect(body).not.toContain(`${h.property.name} ·`);
      const { id: propertyId } = await database.property.create({
        data: {
          ...{ organizationId: h.organizationId, name: 'Oak Row', type: 'MULTI_UNIT' },
          ...{ street: '2 Oak St', city: 'Austin', state: 'TX', postalCode: '78702' },
        },
      });
      await database.unit.updateMany({
        where: { organizationId: h.organizationId },
        data: { propertyId },
      });
      await h.change('DONE', later(noon, 2 * UNDO_MS));
      expect((await h.run(later(noon, 3 * UNDO_MS), mail.channel)).considered).toBe(0);
    });

    it('go out after all when they were only kept in a sandbox', async () => {
      const h = await leak();
      await h.change('ASSIGNED', noon);
      expect((await h.run(noon)).sent).toBe(1);
      const mail = server();
      expect(await h.run(later(noon, 2 * UNDO_MS), mail.channel)).toEqual({
        considered: 1,
        sent: 1,
      });
      expect((await h.run(later(noon, 3 * UNDO_MS), mail.channel)).considered).toBe(0);
    });

    it('can be sent for one request alone', async () => {
      const h = await leak(['REPAIR_UPDATE', 'RENT_DUE']);
      await h.change('ASSIGNED', noon);
      const only = (requestId: string) =>
        sendNotices(h.organizationId, sandbox, { client: database, now: noon, requestId });
      expect((await only('another')).considered).toBe(0);
      expect(await only(h.request.id)).toEqual({ considered: 1, sent: 1 });
      expect((await h.sent()).map(({ kind }) => kind)).toEqual(['REPAIR_UPDATE']);
    });
  });

  it('wait for the first signatures on a new lease, unless rent has been paid', () =>
    rolledBack(database, async (client) => {
      const h = await landlord(['RENT_DUE'], client);
      const sentOut = async (name: string, signedAt?: Date) => {
        const lease = await h.lease([await h.tenant(name)]);
        await client.leaseAgreement.create({
          data: {
            organizationId: h.organizationId,
            leaseId: lease.id,
            version: 1,
            snapshot: {},
            snapshotHash: 'a'.repeat(64),
            signedAt,
          },
        });
        return lease;
      };
      await sentOut('Waiting');
      await sentOut('Signed', at('2026-12-20'));
      const lease = await sentOut('Paying');
      await client.payment.create({
        data: {
          organizationId: h.organizationId,
          leaseId: lease.id,
          amount: '1850.00',
          status: 'SUCCEEDED',
          providerReference: `paid-${lease.id}`,
          paidAt: at('2026-12-02'),
        },
      });
      await h.run(at('2026-12-29'));
      expect((await h.sent()).map(({ body }) => /^Hello (\w+)/.exec(body)![1]).sort()).toEqual([
        'Paying',
        'Signed',
      ]);
    }));
});
