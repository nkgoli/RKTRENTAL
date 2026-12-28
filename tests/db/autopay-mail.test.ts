import type { PrismaClient } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { sendAutopayMails } from '@/lib/autopay/mail';
import { runAutopay } from '@/lib/autopay/round';
import { setAutopay, stopAutopay, stopAutopayOf, type AutopayChoice } from '@/lib/autopay/settings';
import { connect } from '@/lib/db/connect';
import { setOnlineFor } from '@/lib/leases/settings';
import type { OpenChannel } from '@/lib/mail/channel';
import { listNotices } from '@/lib/notifications/history';
import { sendNotices } from '@/lib/notifications/run';
import { setNotice } from '@/lib/notifications/settings';
import { turnOffLogin } from '@/lib/tenants/login';
import { agreed, at, autopayLandlord, due, RENT } from './autopay-landlord';
import { d, savedMethod } from './landlord';
import { rolledBack } from './rolled-back';

const channel: OpenChannel = {
  mode: 'sandbox',
  origin: 'https://rentals.example',
  transport: { name: 'mock', send: vi.fn() },
};

async function landlord(client: PrismaClient) {
  const h = await autopayLandlord(client);
  const { organizationId } = h;
  await client.organization.update({
    where: { id: organizationId },
    data: { name: 'Harbor Homes' },
  });
  const user = async (name: string, role: 'MANAGER' | 'TENANT', data = {}) =>
    client.user.create({
      data: {
        organizationId,
        name,
        role,
        email: `${name.toLowerCase()}-${randomUUID()}@example.test`,
        passwordHash: 'scrypt$hash',
        ...data,
      },
    });
  const jordan = await user('Jordan', 'MANAGER');
  /** Gives somebody a login, and with it an address. */
  const login = async (tenantId: string, name: string, data = {}) => {
    const { id: userId, email } = await user(name, 'TENANT', data);
    await client.tenant.update({ where: { id: tenantId }, data: { name, email, userId } });
    return email;
  };
  const alex = async (data: Parameters<typeof h.lease>[0] = {}) => {
    const lease = await h.lease(data);
    return { ...lease, email: await login(lease.tenantId, 'Alex') };
  };
  const casey = async (leaseId: string) => {
    const tenantId = await h.tenant();
    await client.leaseTenant.create({ data: { organizationId, leaseId, tenantId } });
    return { tenantId, email: await login(tenantId, 'Casey') };
  };
  const last4 = (tenantId: string, digits = '6789') =>
    client.paymentMethod.updateMany({ where: { tenantId }, data: { last4: digits } });
  /** What went out since the last look: to whom, about what, and all it says. */
  const seen = new Set<string>();
  const news = async () => {
    const rows = await client.emailDelivery.findMany({
      where: { organizationId },
      orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    });
    const fresh = rows.filter(({ id }) => !seen.has(id));
    for (const { id } of fresh) seen.add(id);
    return fresh;
  };
  const write = async (now: Date, autopayId?: string) => {
    await sendAutopayMails(organizationId, channel, { client, now, autopayId });
    return news();
  };
  return { ...h, user, jordan, login, alex, casey, last4, news, write };
}
type Mail = { subject: string; body: string; recipient: string };
const subjects = (mails: Mail[]) =>
  mails.map(({ subject }) => subject.replace(/Maple Court · Unit \d+/, 'the home')).sort();

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('emails about autopay', () => {
  const prisma = connect();
  afterEach(() => vi.unstubAllEnvs());
  afterAll(() => prisma.$disconnect());

  const choice = (
    unitId: string,
    paymentMethodId: string,
    change: Partial<AutopayChoice> = {},
  ): AutopayChoice => ({
    unitId,
    paymentMethodId,
    daysBefore: 0,
    shareCents: null,
    rentCents: RENT,
    ...change,
  });

  it('give tenants a copy of what they agreed to, and say when it is off', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { unitId, tenantId, email } = await h.alex();
      const tenant = { organizationId: h.organizationId, tenantId, name: 'Alex' };
      const bank = await savedMethod(client, tenant, { last4: '6789' });
      const card = await savedMethod(client, tenant, { type: 'card', last4: '4242' });
      const set = (change: Partial<AutopayChoice>, now: Date) =>
        setAutopay(tenant, choice(unitId, bank, change), { client, provider: h.provider, now });

      const { autopayId } = await set({}, agreed);
      const [on, ...others] = await h.write(agreed, autopayId);
      expect(others).toEqual([]);
      expect(on).toMatchObject({ kind: 'AUTOPAY', recipient: email, status: 'RECORDED' });
      expect(subjects([on])).toEqual(['Autopay is on for the home']);
      expect(on.body).toContain(
        'You let Harbor Homes take your rent from your bank account ••••6789 each month, on the day it is due, up to $1,850, until you turn autopay off.',
      );
      expect(on.body).toContain('First payment: January 1, 2027\nRent: $1,850\n');
      expect(on.body).toContain(`https://rentals.example/pay/autopay?home=${unitId}`);
      expect(on.body).not.toContain('Email notices');
      // The next round has nothing to add.
      expect(await h.write(at('12-10T20:00'))).toEqual([]);

      const later = at('12-12T18:00');
      await set({ daysBefore: 3, paymentMethodId: card }, later);
      const [changed] = await h.write(later);
      expect(subjects([changed])).toEqual(['Autopay changed for the home']);
      expect(changed.body).toContain('your card ••••4242 each month, 3 days before it is due');
      expect(changed.body).toContain(
        'Next payment: December 29, 2026\nRent: $1,850\nCard fee: $53.65',
      );

      await stopAutopay(tenant, unitId, { client, now: later });
      const [off] = await h.write(later);
      expect(subjects([off])).toEqual(['Autopay is off for the home']);
      expect(off.body).toContain('From now on, you pay your rent yourself.');
      expect(off.body).toContain('If you didn’t do this, reply to this email.');
      expect(off.body).not.toContain('on its way');
      expect(await h.write(later)).toEqual([]);
    }));

  it('say that it was their landlord who turned it off', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.alex();
      const { unitId, tenantId, email } = lease;
      const id = await h.autopay(lease, { type: 'ach' });
      await h.round();
      await h.write(due);
      const editor = { organizationId: h.organizationId, name: 'Jordan' };
      const later = at('01-02T09:00');
      expect(await stopAutopayOf(editor, { tenantId, unitId }, { client, now: later })).toEqual({
        autopayId: id,
      });
      const [off, ...others] = await h.write(later, id);
      expect(others).toEqual([]);
      expect(off).toMatchObject({ kind: 'AUTOPAY', recipient: email });
      expect(subjects([off])).toEqual(['Autopay is off for the home']);
      expect(off.body).toContain(
        'Harbor Homes turned it off. From now on, you pay your rent yourself. A payment of $1,850 is still on its way.',
      );
      expect(off.body).not.toContain('If you didn’t do this');
    }));

  it('leave out the button for a tenant whose login ended with it', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.alex();
      const casey = await h.casey(lease.id);
      const id = await h.autopay(lease);
      const editor = { organizationId: h.organizationId, name: 'Jordan' };
      const off = (tenantId: string) => turnOffLogin(editor, tenantId, { client, now: due });
      // What Casey had was only a login.
      expect(await off(casey.tenantId)).toEqual({ autopays: [] });
      expect(await off(lease.tenantId)).toEqual({ autopays: [id] });
      const [mail, ...others] = await h.write(due, id);
      expect(others).toEqual([]);
      expect(mail).toMatchObject({ kind: 'AUTOPAY', recipient: lease.email });
      expect(mail.body).toContain('Harbor Homes turned it off. From now on, you pay your rent');
      expect(mail.body).toContain('To answer, reply to this email.');
      // They couldn't open anything.
      expect(mail.body).not.toContain('https://rentals.example');
      expect(await h.write(due)).toEqual([]);
    }));

  it('say what was paid, and with what', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const [card, bank] = [await h.alex(), await h.alex()];
      const quiet = await h.lease();
      await h.login(quiet.tenantId, 'Quinn', { emailNotificationsEnabled: false });
      await h.autopay(card);
      const id = await h.autopay(bank, { type: 'ach' });
      await h.autopay(quiet);
      await h.last4(card.tenantId, '4242');
      await h.last4(bank.tenantId);
      expect(await h.round()).toBe(3);
      const mails = await h.write(due);
      expect(subjects(mails)).toEqual([
        'Autopay paid $1,850 for the home',
        'Autopay sent $1,850 for the home',
      ]);
      const to = (address: string) => mails.find(({ recipient }) => recipient === address)!.body;
      expect(to(card.email)).toContain('It is for your January rent.\n\nHome: Maple Court · ');
      expect(to(card.email)).toContain('Card fee: $53.65\nPaid with: Card ••••4242\n');
      expect(to(card.email)).toContain('Email notices');
      expect(to(bank.email)).toContain('From a bank, it takes a few days to arrive.');
      expect(to(bank.email)).not.toContain('Card fee');
      // It arrives, and nothing more is said about it.
      await client.payment.updateMany({
        where: { status: 'PENDING', leaseId: bank.id },
        data: { status: 'SUCCEEDED' },
      });
      expect(await h.write(at('01-03T15:00'))).toEqual([]);
      // Turned off while money is on its way.
      await client.payment.updateMany({
        where: { leaseId: bank.id, autopayRunId: { not: null } },
        data: { status: 'PENDING' },
      });
      await client.autopay.update({ where: { id }, data: { stoppedAt: at('01-03T15:00') } });
      const [off] = await h.write(at('01-03T15:00'));
      expect(off.body).toContain('A payment of $1,850 is still on its way.');
    }));

  it('say what it couldn’t get, for as long as that is open', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const [declined, returned, paid] = [await h.alex(), await h.alex(), await h.alex()];
      await h.autopay(declined, { token: 'pm_declined' });
      await h.autopay(returned, { type: 'ach' });
      await h.autopay(paid, { token: 'pm_declined_too' });
      await h.last4(declined.tenantId, '4242');
      expect(await h.round()).toBe(1);
      // One has paid it in another way by the time the email would go out.
      await h.pay(paid.id, '1850.00', '2027-01-01');
      const mails = await h.write(due);
      expect(subjects(mails)).toEqual([
        'Autopay didn’t go through for the home',
        'Autopay sent $1,850 for the home',
      ]);
      const failed = mails.find(({ recipient }) => recipient === declined.email)!;
      expect(failed.body).toContain(
        'Your January rent is still open. Autopay won’t try again for it, so please pay it yourself.',
      );
      expect(failed.body).toContain(
        'To pay: $1,850\nDue: January 1, 2027\nTried with: Card ••••4242\nReason: Declined by the bank\n',
      );
      expect(failed.body).toContain('Pay rent:\nhttps://rentals.example/pay\n');
      expect(failed.body).not.toContain('Email notices');
      // A bank can send it back days later.
      await client.payment.updateMany({
        where: { status: 'PENDING', leaseId: returned.id },
        data: { status: 'FAILED', failure: 'money' },
      });
      const [back] = await h.write(at('01-06T15:00'));
      expect(back).toMatchObject({ recipient: returned.email });
      expect(back.body).toContain('\nReason: Not enough money\n');
      expect(subjects([back])).toEqual(['Autopay didn’t go through for the home']);
      expect(await h.write(at('01-06T16:00'))).toEqual([]);
    }));

  it('say so too when it was too late for it', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.alex();
      await h.autopay(lease, { type: 'ach' });
      expect(await h.round(at('01-08T15:00'))).toBe(0);
      expect(await h.runs(lease.id)).toEqual([['2027-01-01', 'MISSED']]);
      const [mail, ...others] = await h.write(at('01-08T15:00'));
      expect(others).toEqual([]);
      expect(subjects([mail])).toEqual(['Autopay didn’t go through for the home']);
      // That is nobody's bank's doing.
      expect(mail.body).not.toContain('Reason');
    }));

  it('say so when what they pay with doesn’t work any more', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.alex();
      const id = await h.autopay(lease);
      await client.paymentMethod.updateMany({
        where: { autopays: { some: { id } } },
        data: { problem: 'expired', last4: '4242' },
      });
      expect(await h.round()).toBe(0);
      expect(h.charge).not.toHaveBeenCalled();
      expect(await h.runs(lease.id)).toEqual([['2027-01-01', 'MISSED']]);
      const [mail] = await h.write(due);
      expect(subjects([mail])).toEqual(['Autopay didn’t go through for the home']);
      expect(mail.body).toContain('Tried with: Card ••••4242\nReason: Card expired\n');
    }));

  it('say so where their landlord takes no online payments for their lease', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const [lease, declined] = [await h.alex(), await h.alex()];
      await h.autopay(lease);
      await h.autopay(declined, { token: 'pm_declined' });
      await h.last4(lease.tenantId, '4242');
      const off = ({ id }: { id: string }, now: Date) =>
        setOnlineFor({ organizationId: h.organizationId, name: 'Jordan' }, id, false, {
          client,
          now,
        });
      await off(lease, agreed);
      await h.round();
      // What the bank said before that stays the reason.
      await off(declined, due);
      const mails = await h.write(due);
      expect(subjects(mails)).toEqual([
        'Autopay didn’t go through for the home',
        'Autopay didn’t go through for the home',
      ]);
      const body = (address: string) => mails.find(({ recipient }) => recipient === address)!.body;
      expect(body(lease.email)).toContain(
        'To pay: $1,850\nDue: January 1, 2027\nTried with: Card ••••4242\nReason: Online payments are off\n',
      );
      expect(body(declined.email)).toContain('\nReason: Declined by the bank\n');
    }));

  it('ask for the new amount once the rent goes up', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const own = await h.alex({ endDate: d('2027-01-31'), term: 'FIXED' });
      const tenant = { organizationId: h.organizationId, tenantId: own.tenantId, name: 'Alex' };
      const options = { client, provider: h.provider };
      const bank = await savedMethod(client, tenant);
      await setAutopay(tenant, choice(own.unitId, bank), { ...options, now: agreed });
      expect(await h.write(agreed)).toHaveLength(1);
      expect(await h.write(at('12-20T15:00'))).toEqual([]);
      await h.lease({
        ...{ unitId: own.unitId, tenantId: own.tenantId },
        startDate: d('2027-02-01'),
        endDate: d('2028-01-31'),
        monthlyRent: '1950.00',
      });
      const [more] = await h.write(at('12-20T16:00'));
      expect(subjects([more])).toEqual(['Your rent for the home is going up']);
      expect(more.body).toContain(
        'Autopay only pays the $1,850 you agreed to. Confirm the new amount, and it pays all of it.',
      );
      expect(more.body).toContain('New rent: $1,950 a month\nDue: February 1, 2027');
      expect(await h.write(at('12-21T15:00'))).toEqual([]);
      await setAutopay(tenant, choice(own.unitId, bank, { rentCents: 195_000 }), {
        ...options,
        now: at('12-22T15:00'),
      });
      const [changed, ...rest] = await h.write(at('12-22T15:00'));
      expect(rest).toEqual([]);
      expect(changed.body).toContain('up to $1,950');
    }));

  it('leave out what is old, and whoever it isn’t about', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.alex();
      const casey = await h.casey(lease.id);
      const id = await h.autopay(lease, { share: '1000.00', upTo: '1000.00', type: 'ach' });
      expect(await h.write(at('12-14T18:00'))).toEqual([]);
      await h.round();
      const mails = await h.write(due);
      expect(mails.map(({ recipient }) => recipient)).toEqual([lease.email]);
      expect(subjects(mails)).toEqual(['Autopay sent $1,000 for the home']);
      // Whoever pays that: it is open.
      expect(mails[0].body).toContain('Left to pay: $850');
      expect(await h.write(due, 'another')).toEqual([]);
      // Their lease has ended, and with it autopay.
      await client.lease.update({ where: { id: lease.id }, data: { status: 'ENDED' } });
      await h.round(at('01-10T15:00'));
      const [off] = await h.write(at('01-10T15:00'));
      expect(off.recipient).toBe(lease.email);
      expect(off.body).toContain('Your lease has ended, so nothing more is taken.');
      expect((await client.autopay.findUniqueOrThrow({ where: { id } })).stoppedAt).toBeTruthy();
      expect(casey.email).toBeTruthy();
      const listed = await listNotices(h.organizationId, { skip: 0, take: 20 }, client);
      expect(listed.map(({ kind, tenant }) => [kind, tenant?.name])).toEqual([
        ['AUTOPAY', 'Alex'],
        ['AUTOPAY', 'Alex'],
      ]);
    }));

  it('go out with each round, for every landlord', () =>
    rolledBack(prisma, async (client) => {
      vi.stubEnv('ROCKETRENTAL_SANDBOX', 'true');
      const [one, two] = [await landlord(client), await landlord(client)];
      const [first, second] = [await one.alex(), await two.alex()];
      await one.autopay(first);
      await two.autopay(second);
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      await runAutopay({ client, now: due, provider: one.provider });
      expect(subjects(await one.news())).toEqual(['Autopay paid $1,850 for the home']);
      expect(subjects(await two.news())).toEqual(['Autopay paid $1,850 for the home']);
      expect(errors).not.toHaveBeenCalled();
      errors.mockRestore();
    }));

  describe('and the one about rent that is due soon', () => {
    const soon = at('12-29T16:00');
    const announce = async (h: Awaited<ReturnType<typeof landlord>>, client: PrismaClient) => {
      const by = { organizationId: h.organizationId, subjectId: h.jordan.id };
      await setNotice(by, 'RENT_DUE', true, { client, now: agreed });
      await sendNotices(h.organizationId, channel, { client, now: soon, provider: h.provider });
      return h.news();
    };

    it('says that autopay pays it', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const [auto, hand] = [await h.alex(), await h.alex()];
        await h.autopay(auto, { daysBefore: 1 });
        await h.last4(auto.tenantId, '4242');
        const mails = await announce(h, client);
        const to = (address: string) => mails.find(({ recipient }) => recipient === address)!;
        expect(mails).toHaveLength(2);
        expect(subjects([to(auto.email)])).toEqual([
          'Autopay pays $1,850 for the home on December 31',
        ]);
        expect(to(auto.email).body).toContain(
          'It is for your January rent. You don’t have to do anything.',
        );
        expect(to(auto.email).body).toContain(
          'Card fee: $53.65\nPaid with: Card ••••4242\nDue: January 1, 2027',
        );
        expect(subjects([to(hand.email)])).toEqual(['Rent for the home is due January 1']);
        expect(to(hand.email).body).not.toContain('Autopay');
      }));

    it('asks those who live with them for what is left', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const [part, all] = [await h.alex(), await h.alex()];
        const [casey, robin] = [await h.casey(part.id), await h.casey(all.id)];
        await h.autopay(part, { share: '1000.00', upTo: '1000.00' });
        await h.autopay(all);
        // A deposit that is due with the rent of the second.
        await client.charge.create({
          data: {
            organizationId: h.organizationId,
            leaseId: all.id,
            kind: 'DEPOSIT',
            amount: '300.00',
            originalAmount: '300.00',
            dueDate: d('2027-01-01'),
          },
        });
        const mails = await announce(h, client);
        const body = (address: string) =>
          mails.find(({ recipient }) => recipient === address)!.body;
        expect(mails).toHaveLength(4);
        expect(body(part.email)).toContain('$850 is left to pay.');
        expect(body(casey.email)).toContain(
          'Your January rent is due on January 1. Autopay pays $1,000 of it.',
        );
        expect(body(casey.email)).toContain('To pay: $850');
        expect(body(all.email)).toContain('$300 is left to pay.');
        expect(body(robin.email)).toContain(
          'Your January rent and other charges are due on January 1. Autopay pays $1,850 of it.',
        );
        expect(body(robin.email)).toContain('To pay: $300');
      }));

    it('leaves alone whoever has nothing to pay, and asks everybody while it can’t pay', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const lease = await h.alex();
        await h.casey(lease.id);
        await h.autopay(lease);
        expect((await announce(h, client)).map(({ recipient }) => recipient)).toEqual([
          lease.email,
        ]);
        const asked = ['Rent for the home is due January 1', 'Rent for the home is due January 1'];
        const again = async () => {
          await client.emailDelivery.deleteMany({ where: { organizationId: h.organizationId } });
        };
        await again();
        const online = (on: boolean) =>
          setOnlineFor({ organizationId: h.organizationId, name: 'Jordan' }, lease.id, on, {
            client,
          });
        await online(false);
        await sendNotices(h.organizationId, channel, { client, now: soon, provider: h.provider });
        expect(subjects(await h.news())).toEqual(asked);
        await online(true);
        await again();
        vi.stubEnv('ROCKETRENTAL_SANDBOX', 'false');
        vi.stubEnv('STRIPE_SECRET_KEY', '');
        await sendNotices(h.organizationId, channel, { client, now: soon });
        expect(subjects(await h.news())).toEqual(asked);
      }));
  });
});
