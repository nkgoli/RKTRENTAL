import type { PrismaClient as Client } from '@prisma/client';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startReport } from '@/lib/condition/store';
import { connect } from '@/lib/db/connect';
import { depositLines, depositOf, loadDeposit, loadTenantDeposit } from '@/lib/deposits/load';
import { emailStatement, remindOfDeposits, tellStatement } from '@/lib/deposits/news';
import { reopenStatement, sendStatement } from '@/lib/deposits/send';
import { changeDraft, saveDeduction, sayWhere } from '@/lib/deposits/store';
import type { MailChannel } from '@/lib/mail/channel';
import type { ReminderTransport } from '@/lib/notifications/reminder-transport';
import { byCheck, depositOn, drafts, leave, now, read, send, year } from './deposit-landlord';
import { d } from './landlord';
import { keepsGoing, rolledBack } from './rolled-back';
import { stayLandlord, type StayLandlord } from './stay-landlord';

/** A mail server, for the tests that need one. */
type Send = ReminderTransport['send'];
const server = vi.hoisted(() => ({ send: null as Send | null }));
vi.mock('@/lib/mail/channel', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/mail/channel')>();
  const mailChannel: typeof real.mailChannel = async (...args) =>
    server.send
      ? {
          mode: 'live',
          origin: 'https://rentals.example',
          transport: { name: 'smtp', send: server.send },
        }
      : real.mailChannel(...args);
  return { ...real, mailChannel };
});

const later = (days: number, from = now) => new Date(from.getTime() + days * 86_400_000);
const env = { ROCKETRENTAL_SANDBOX: 'true', PORT: '3111' };

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('who hears of a deposit', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());
  const check = (title: string, run: (h: StayLandlord, client: Client) => Promise<void>) =>
    it(title, () =>
      rolledBack(prisma, async (inside) => {
        const client = keepsGoing(inside);
        return run(await stayLandlord(client, now), client);
      }),
    );
  const mails = (client: Client, { organizationId }: StayLandlord) =>
    client.emailDelivery.findMany({ where: { organizationId }, orderBy: { recipient: 'asc' } });

  describe('the tenants', () => {
    const channel = { origin: 'https://rentals.example', transport: { name: 'mock' as const } };
    const transport = (answer: () => Promise<{ status: 'ACCEPTED' }>) => ({
      ...channel,
      transport: { name: 'smtp' as const, send: vi.fn(answer) },
    });
    const kept = vi.spyOn(console, 'error');
    beforeEach(() => void kept.mockImplementation(() => {}));
    afterEach(() => kept.mockReset());

    check('get all of it by email, or else the letter', async (h, client) => {
      const { alex, jordan, organizationId } = h;
      const options = { client, now };
      const { id: noLogin } = await client.tenant.create({
        data: { organizationId, name: 'Bea Lind', email: 'bea@example.test' },
      });
      const { id: noEmail } = await client.tenant.create({
        data: { organizationId, name: 'Paper Only', email: '' },
      });
      const lease = await h.lives([alex, { id: noLogin }, { id: noEmail }], '2026-01-01', {
        deposit: '1850.00',
        term: 'FIXED',
      });
      await depositOn(client, h, lease.id);
      await h.pay(lease.id, '1850.00', '2026-01-01');
      await leave(h, client, lease.id);
      const blind = { what: 'Broken blind', cents: 45_00, roomId: null };
      await saveDeduction(jordan, lease.id, null, blind, options);
      // Before it goes out, one sees whom it will reach.
      const page = (over = {}) => loadDeposit(jordan, lease.id, { ...options, ...over });
      const reach = async (over = {}) => {
        const { byEmail, letter } = (await page(over))!;
        return { byEmail: byEmail.map(({ name, problem }) => [name, problem]), letter };
      };
      const both = [
        ['Alex Rivera', null],
        ['Bea Lind', null],
      ];
      const paper = { how: 'By mail', to: ['Paper Only'] };
      expect(await reach()).toEqual({ byEmail: both, letter: paper });
      expect(await reach({ email: false })).toEqual({
        byEmail: [],
        letter: { how: 'By mail', to: ['Alex Rivera', 'Bea Lind', 'Paper Only'] },
      });

      const { returnId } = await send(h, client, lease.id);
      const live = transport(async () => ({ status: 'ACCEPTED' }));
      // Nobody has been written to yet.
      expect((await reach()).letter!.to).toHaveLength(3);
      await tellStatement(jordan, returnId, live, { client });
      expect(await reach()).toEqual({ byEmail: both, letter: paper });
      const [toAlex, toBea, ...others] = (await mails(client, h)).sort((a) =>
        a.recipient === alex.email ? -1 : 1,
      );
      expect(others).toEqual([]);
      expect(toAlex).toMatchObject({
        kind: 'DEPOSIT',
        recipient: alex.email,
        subject: 'Deposit statement for Maple Court 101',
      });
      const sent = live.transport.send.mock.calls.map(([mail]: unknown[]) => mail) as {
        body: string;
        replyTo: string;
      }[];
      expect(sent.map(({ replyTo }) => replyTo)).toEqual([jordan.email, jordan.email]);
      for (const words of ['Harbor Homes returned', 'Security deposit: $1,850.00'])
        expect(sent[0].body).toContain(words);
      expect(sent[0].body).toContain('Broken blind: −$45.00');
      expect(sent[0].body).toContain('Check 1042, January 4, 2027');
      // Only somebody with a login can open it.
      const link = `https://rentals.example/deposit?lease=${lease.id}`;
      expect(sent[0].body).toContain(link);
      expect(sent[1].body).not.toContain('rentals.example');
      expect(toBea.recipient).toBe('bea@example.test');

      // The same statement goes out once. A new one is news again.
      await tellStatement(jordan, returnId, live, { client });
      expect(live.transport.send).toHaveBeenCalledTimes(2);
      await reopenStatement(jordan, lease.id, options);
      await tellStatement(jordan, returnId, live, { client });
      expect(live.transport.send).toHaveBeenCalledTimes(2);
      const { seen } = await read(client, h, lease.id);
      const next = { client, now: later(1), storage: h.storage };
      await sendStatement(jordan, lease.id, { seen, paid: byCheck }, next);
      await tellStatement(jordan, returnId, live, { client });
      expect(live.transport.send).toHaveBeenCalledTimes(4);
    });

    check('can be emailed once more, or for the first time', async (h, client) => {
      const { jordan, organizationId } = h;
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const channel = {
        ...transport(async () => ({ status: 'ACCEPTED' })),
        mode: 'live',
      } as const;
      const { send: post } = channel.transport;
      const again = (at: Date, over: Partial<MailChannel> = {}) =>
        emailStatement(jordan, lease.id, { ...channel, ...over } as MailChannel, {
          ...{ client, now: at },
        });
      // Before it is sent there is nothing to tell.
      await expect(again(now)).rejects.toMatchObject({ message: 'This is gone. Reload the page.' });
      const note = 'Thank you.\nJordan';
      await changeDraft(jordan, lease.id, { note }, { client, now });
      await send(h, client, lease.id, null);
      const page = async () => {
        const { byEmail, letter, canEmail } = (await loadDeposit(jordan, lease.id, {
          ...{ client, now },
        }))!;
        return { byEmail, onPaper: letter?.to, canEmail };
      };
      // It was only written down: they may have it on paper.
      expect(await page()).toEqual({ byEmail: [], onPaper: ['Alex Rivera'], canEmail: true });
      const at = new Date();
      expect(await again(at)).toEqual({ sent: ['Alex Rivera'], test: false, problems: [] });
      expect(await page()).toEqual({
        ...{ byEmail: [{ name: 'Alex Rivera', problem: null }], onPaper: undefined },
        canEmail: true,
      });
      const [[{ body }]] = post.mock.calls as unknown as [[{ body: string }]];
      expect(body).toMatch(/nothing more is owed[^\n]*\s+Thank you\.\s+Jordan/i);
      // Not twice in a minute, but later.
      expect(await again(later(0, new Date(at.getTime() + 5_000)))).toEqual({
        ...{ sent: [], test: false, problems: ['Just sent. Try again in a minute.'] },
      });
      expect(post).toHaveBeenCalledTimes(1);
      // That is no fault of the app.
      expect(kept).not.toHaveBeenCalled();
      expect((await again(new Date(at.getTime() + 120_000))).sent).toEqual(['Alex Rivera']);
      expect(post).toHaveBeenCalledTimes(2);
      const keys = (await mails(client, h)).map(({ eventKey }) => eventKey);
      expect(new Set(keys).size).toBe(2);

      const off = { mode: 'off', reason: 'Email isn’t set up.' } as const;
      await expect(again(now, off)).rejects.toMatchObject({ message: 'Email isn’t set up.' });
      const mock = { mode: 'sandbox', transport: { name: 'mock', send: vi.fn() } } as const;
      const day = 86_400_000;
      expect(await again(new Date(at.getTime() + day), mock)).toMatchObject({
        ...{ sent: ['Alex Rivera'], test: true },
      });
      const stranger = await stayLandlord(client, now);
      const theirs = { ...jordan, organizationId: stranger.organizationId };
      await expect(
        emailStatement(theirs, lease.id, channel as MailChannel, { client, now }),
      ).rejects.toMatchObject({ message: 'This is gone. Reload the page.' });
      expect(await client.emailDelivery.count({ where: { organizationId } })).toBe(3);
    });

    check('are reached once their address is put right', async (h, client) => {
      const { alex, jordan } = h;
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const { returnId } = await send(h, client, lease.id, null);
      const answers = [{ status: 'FAILED', errorCode: 'SMTP_RECIPIENT' }, { status: 'ACCEPTED' }];
      const channel = {
        ...{ mode: 'live', origin: 'https://rentals.example' },
        transport: { name: 'smtp', send: vi.fn(async () => answers.shift()) },
      } as unknown as MailChannel & { mode: 'live' };
      const failed = 'The email to Alex Rivera failed. The mail server refused the address.';
      expect(await tellStatement(jordan, returnId, channel, { client })).toEqual({
        ...{ sent: [], test: false, problems: [failed] },
      });
      const page = async (over = {}) => {
        const view = (await loadDeposit(jordan, lease.id, { client, now, ...over }))!;
        return [view.byEmail, view.letter?.to, view.canEmail];
      };
      expect(await page()).toEqual([
        ...[[{ name: 'Alex Rivera', problem: failed }], ['Alex Rivera'], true],
      ]);
      expect((await page({ email: false }))[2]).toBe(false);
      const { tenant } = client;
      await tenant.update({ where: { id: alex.id }, data: { email: 'nowhere' } });
      expect((await page())[2]).toBe(false);
      await tenant.update({ where: { id: alex.id }, data: { email: 'new@example.test' } });
      await client.user.updateMany({
        where: { tenant: { id: alex.id } },
        data: { email: 'new@example.test' },
      });
      // That one was for somebody else, if for anybody.
      expect(await page()).toEqual([[], ['Alex Rivera'], true]);
      expect((await emailStatement(jordan, lease.id, channel, { client })).sent).toHaveLength(1);
      expect(await page()).toEqual([[{ name: 'Alex Rivera', problem: null }], undefined, true]);
      // One that got there stays, whatever becomes of the next.
      answers.push({ status: 'FAILED', errorCode: 'SMTP_UNREACHABLE' });
      const minutes = new Date(Date.now() + 300_000);
      await emailStatement(jordan, lease.id, channel, { client, now: minutes });
      expect(await page()).toEqual([[{ name: 'Alex Rivera', problem: null }], undefined, true]);
      // It got to an address of theirs that has changed since: that is still where it went.
      await tenant.update({ where: { id: alex.id }, data: { email: 'newer@example.test' } });
      expect((await page())[0]).toEqual([{ name: 'new@example.test', problem: null }]);
    });

    check('have the last word on an address that was tried again', async (h, client) => {
      const { jordan } = h;
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const { returnId } = await send(h, client, lease.id, null);
      const answers = [
        { status: 'FAILED', errorCode: 'SMTP_RECIPIENT' },
        { status: 'FAILED', errorCode: 'SMTP_UNREACHABLE' },
        { status: 'ACCEPTED' },
      ];
      const channel = {
        ...{ mode: 'live', origin: 'https://rentals.example' },
        transport: { name: 'smtp', send: vi.fn(async () => answers.shift()) },
      } as unknown as MailChannel & { mode: 'live' };
      const said = async () =>
        (await loadDeposit(jordan, lease.id, { client, now }))!.byEmail.map(
          ({ problem }) => problem,
        );
      const first = (await tellStatement(jordan, returnId, channel, { client })).problems;
      expect(await said()).toEqual(first);
      const again = async (minutes: number) => {
        const when = new Date(Date.now() + minutes * 60_000);
        return (await emailStatement(jordan, lease.id, channel, { client, now: when })).problems;
      };
      const second = await again(5);
      expect(second).toHaveLength(1);
      expect(second).not.toEqual(first);
      expect(await said()).toEqual(second);
      expect(await again(10)).toEqual([]);
      expect(await said()).toEqual([null]);
    });

    check('stand there when their email failed', async (h, client) => {
      const { jordan, alex } = h;
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const { returnId } = await send(h, client, lease.id, null);
      const broken = transport(async () => {
        throw new Error('no route to the mail server');
      });
      await tellStatement(jordan, returnId, broken, { client });
      const view = (await loadDeposit(jordan, lease.id, { client, now }))!;
      expect(view.byEmail).toEqual([
        { name: 'Alex Rivera', problem: expect.stringMatching(/^The email to Alex Rivera /) },
      ]);
      expect(view.letter).toEqual({ how: 'By mail', to: ['Alex Rivera'] });
      // Another landlord can't send it, or see it.
      const stranger = await stayLandlord(client, now);
      await tellStatement(stranger.jordan, returnId, broken, { client });
      expect(broken.transport.send).toHaveBeenCalledTimes(1);
      expect(await loadDeposit(stranger.jordan, lease.id, { client, now })).toBeNull();
      expect(await loadDeposit(alex, lease.id, { client, now })).toBeNull();
    });
  });

  describe('the landlord', () => {
    const remind = (client: Client, when: Date) => remindOfDeposits({ client, env, now: when });
    afterEach(() => void (server.send = null));

    check('is reminded a week before the last day, once', async (h, client) => {
      const { organizationId, jordan } = h;
      await h.manager('Casey Holt');
      await h.manager('Quiet Manager', { emailNotificationsEnabled: false });
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      // They left on December 31, and Texas gives 30 days.
      await remind(client, d('2027-01-22'));
      expect(await mails(client, h)).toEqual([]);
      await remind(client, d('2027-01-23'));
      const [toCasey, toJordan, ...others] = await mails(client, h);
      expect(others).toEqual([]);
      expect([toCasey.recipient, toJordan.recipient]).toEqual([
        expect.stringContaining('casey.holt'),
        jordan.email,
      ]);
      const [{ id }] = await drafts(client, h);
      expect(toJordan).toMatchObject({
        kind: 'DEPOSIT',
        // Not another one than before, or landlords would hear of the same day twice.
        eventKey: `deposit-due:${id}`,
        subject: 'Deposit due back by January 30: Maple Court 101',
      });
      expect(toJordan.body).toContain('Alex Rivera');
      expect(toJordan.body).toContain('$1,850.00');
      expect(toJordan.body).toContain(`http://localhost:3111/leases/${lease.id}/deposit`);
      await remind(client, d('2027-01-24'));
      expect(await mails(client, h)).toHaveLength(2);
      // Once there is a mail server, what was only kept goes out, if there still is time.
      server.send = vi.fn<Send>(async () => ({ status: 'ACCEPTED' }));
      await remind(client, d('2027-01-31'));
      expect(server.send).not.toHaveBeenCalled();
      await remind(client, d('2027-01-25'));
      expect(server.send).toHaveBeenCalledTimes(2);
      const [draft] = await drafts(client, h);
      expect(draft.remindedAt).toEqual(d('2027-01-25'));
      // Even where the note of it was lost, nobody gets a second one.
      await client.depositReturn.updateMany({
        where: { organizationId },
        data: { remindedAt: null },
      });
      await remind(client, d('2027-01-26'));
      expect(server.send).toHaveBeenCalledTimes(2);
    });

    check('is reminded of the day that they said themselves', async (h, client) => {
      const { jordan, organizationId } = h;
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const until = (day: string | null) =>
        changeDraft(jordan, lease.id, { dueOn: day ? d(day) : null }, { client, now });
      await until('2027-02-15');
      await remind(client, d('2027-01-25'));
      expect(await mails(client, h)).toEqual([]);
      await remind(client, d('2027-02-08'));
      await remind(client, d('2027-02-09'));
      const subjects = async () =>
        (await mails(client, h)).map(({ subject }) => /by (.*):/.exec(subject)![1]).sort();
      expect(await subjects()).toEqual(['February 15']);
      // Another day is news again, however long ago they left.
      await until('2027-06-20');
      await remind(client, d('2027-06-12'));
      expect(await subjects()).toEqual(['February 15']);
      await remind(client, d('2027-06-13'));
      expect(await subjects()).toEqual(['February 15', 'June 20']);
      await client.depositReturn.updateMany({
        where: { organizationId },
        data: { createdAt: d('2026-12-31'), dueOn: null },
      });
      await remind(client, d('2027-01-25'));
      expect(await subjects()).toEqual(['February 15', 'January 30', 'June 20']);
    });

    check('is reminded an hour later when the mail server was down', async (h, client) => {
      await h.manager('Casey Holt');
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const reminded = async () => (await drafts(client, h))[0].remindedAt;
      server.send = vi.fn<Send>(async () => ({ status: 'FAILED', errorCode: 'SMTP_UNREACHABLE' }));
      await remind(client, d('2027-01-23'));
      // Nobody else would have been reached either.
      expect(server.send).toHaveBeenCalledOnce();
      expect(await reminded()).toBeNull();
      server.send = vi.fn<Send>(async ({ recipient }) =>
        recipient.startsWith('casey')
          ? { status: 'FAILED', errorCode: 'SMTP_RECIPIENT' }
          : { status: 'ACCEPTED' },
      );
      await remind(client, d('2027-01-24'));
      expect(server.send).toHaveBeenCalledTimes(2);
      expect((await mails(client, h)).map(({ status }) => status)).toEqual(['FAILED', 'ACCEPTED']);
      // An address that was refused isn't tried again.
      await remind(client, d('2027-01-25'));
      expect(server.send).toHaveBeenCalledTimes(2);
      expect(await reminded()).toEqual(d('2027-01-25'));
    });

    check('can be reminded alone', async (h, client) => {
      const other = await stayLandlord(client, now);
      for (const landlord of [h, other])
        await leave(landlord, client, (await year(landlord, client)).id);
      const { organizationId } = other;
      await remindOfDeposits({ organizationId, client, env, now: d('2027-01-25') });
      expect(await mails(client, h)).toEqual([]);
      expect(await mails(client, other)).toHaveLength(1);
    });

    check('is not reminded of what is settled, late or not theirs to give', async (h, client) => {
      const lease = await year(h, client);
      await client.lease.update({
        where: { id: lease.id },
        data: { moveOutDate: d('2026-12-31') },
      });
      // Somebody who still lives there, with an address given.
      await sayWhere(h.alex, lease.id, '14 Elm St', { client, now: d('2026-12-20') });
      await remind(client, d('2026-12-28'));
      expect(await mails(client, h)).toEqual([]);
      await leave(h, client, lease.id);
      // After the last day, Today says it every day.
      await remind(client, d('2027-01-31'));
      expect(await mails(client, h)).toEqual([]);
      await send(h, client, lease.id);
      await remind(client, d('2027-01-25'));
      expect(await mails(client, h)).toEqual([]);
    });

    check('is not reminded of a deposit that nobody ever paid', async (h, client) => {
      const { organizationId } = h;
      const over = { deposit: '900.00', term: 'FIXED' } as const;
      const lease = await h.lives([h.alex], '2026-01-01', over);
      await depositOn(client, h, lease.id, '900.00');
      await leave(h, client, lease.id);
      expect(await drafts(client, h)).toHaveLength(1);
      await remind(client, d('2027-01-25'));
      expect(await mails(client, h)).toEqual([]);
      expect(await depositLines(organizationId, [lease.unitId], { client, now })).toEqual(
        new Map(),
      );
    });

    check('hears of it next time when one landlord’s round breaks', async (h, client) => {
      const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const other = await stayLandlord(client, now);
      const theirs = await year(other, client);
      await leave(other, client, theirs.id);
      const send = client.user.findMany.bind(client.user);
      const users = new Proxy(client.user, {
        get: (target, name) =>
          name === 'findMany'
            ? (args: { where: { organizationId: string } }) => {
                if (args.where.organizationId === h.organizationId) throw new Error('gone');
                return send(args as never);
              }
            : Reflect.get(target, name),
      });
      const breaks = new Proxy(client, {
        get: (target, name) => (name === 'user' ? users : Reflect.get(target, name)),
      });
      expect(await remind(breaks, d('2027-01-25'))).toEqual({ considered: 1, sent: 1 });
      expect(errors).toHaveBeenCalledOnce();
      expect(await mails(client, h)).toEqual([]);
      expect(await mails(client, other)).toHaveLength(1);
      await remind(client, d('2027-01-26'));
      expect(await mails(client, h)).toHaveLength(1);
      expect(await mails(client, other)).toHaveLength(1);
      errors.mockRestore();
    });
  });

  describe('the pages', () => {
    check('show the landlord all they need to send it', async (h, client) => {
      const { alex, jordan } = h;
      const lease = await year(h, client);
      const page = (when = now) => loadDeposit(jordan, lease.id, { client, now: when });
      const before = (await page(d('2026-11-15')))!;
      expect(before).toMatchObject({
        over: false,
        due: null,
        told: null,
        sent: null,
        problem: 'They haven’t moved out yet.',
        statement: { inHand: 1850_00 },
      });
      const report = await startReport(jordan, lease.id, 'MOVE_OUT', { client, now });
      await leave(h, client, lease.id);
      const kitchen = await h.room(report, 'Kitchen');
      const oven = { what: 'Oven door', cents: 120_00, roomId: kitchen };
      const id = await saveDeduction(jordan, lease.id, null, oven, { client, now });
      await sayWhere(alex, lease.id, '14 Elm St', { client, now: later(-1) });
      const view = (await page())!;
      expect(view).toMatchObject({
        leaseId: lease.id,
        over: true,
        due: { on: '2027-01-30', past: false, usual: { on: '2027-01-30', within: '30 days' } },
        about: { [id]: { files: [], roomId: kitchen } },
        typed: false,
        told: { by: 'Alex Rivera', on: later(-1).toISOString() },
        problem: null,
        sent: null,
        // First it has to be sent.
        canEmail: false,
      });
      expect(view.rooms).toContainEqual({ id: kitchen, name: 'Kitchen' });
      expect(view.seen).toBe((await read(client, h, lease.id)).seen);
      // The last day itself is still in time.
      for (const [day, past] of [
        ['2027-01-30', false],
        ['2027-01-31', true],
      ] as const)
        expect((await page(d(day)))!.due).toMatchObject({ on: '2027-01-30', past });
      await changeDraft(jordan, lease.id, { dueOn: d('2027-02-15') }, { client, now });
      expect((await page(d('2027-01-31')))!.due).toEqual({
        ...{ on: '2027-02-15', past: false, usual: { on: '2027-01-30', within: '30 days' } },
      });

      // What was sent stays as it was, whatever they are called by now.
      await send(h, client, lease.id, null);
      await client.unit.update({ where: { id: lease.unitId }, data: { number: '9Z' } });
      expect(await page()).toMatchObject({
        sent: { by: 'Jordan Mills', on: now.toISOString(), day: null, letter: expect.any(String) },
        statement: { home: 'Maple Court 101' },
        problem: null,
        letter: { how: 'By mail', to: ['Alex Rivera'] },
      });
      expect(await loadDeposit(jordan, 'unknown', { client, now })).toBeNull();
    });

    check('say when one went out that was written down later', async (h, client) => {
      const { alex, jordan, organizationId } = h;
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const { seen } = await read(client, h, lease.id);
      const said = { seen, paid: null, sentOn: '2027-01-02' };
      await sendStatement(jordan, lease.id, said, { client, now, storage: h.storage });
      const sent = { on: now.toISOString(), day: '2027-01-02' };
      // They have it already: nobody has to mail anything.
      expect(await loadDeposit(jordan, lease.id, { client, now })).toMatchObject({
        ...{ sent, letter: null, byEmail: [], canEmail: true },
      });
      expect(await loadTenantDeposit(alex, lease.id, { client, now })).toMatchObject({ sent });
      const lines = async (when: Date) =>
        (await depositLines(organizationId, [lease.unitId], { client, now: when })).size;
      expect(await depositOf(organizationId, lease.id, { client, now })).toMatchObject({
        sent: '2027-01-02',
      });
      // The panel forgets it as long after that day as any other.
      expect([await lines(d('2027-03-03')), await lines(d('2027-03-04'))]).toEqual([1, 0]);
    });

    check('know no day where neither the lease nor the law has one', async (h, client) => {
      const lease = await year(h, client);
      const page = async () => (await loadDeposit(h.jordan, lease.id, { client, now }))!.due;
      await leave(h, client, lease.id);
      await client.property.updateMany({
        where: { organizationId: h.organizationId },
        data: { state: 'ZZ' },
      });
      expect(await page()).toEqual({ on: null, past: false, usual: null });
      await changeDraft(h.jordan, lease.id, { dueOn: d('2027-01-03') }, { client, now });
      expect(await page()).toEqual({ on: '2027-01-03', past: true, usual: null });
    });

    check('show tenants what they were sent, and what they said', async (h, client) => {
      const { alex, jordan } = h;
      const options = { client, now };
      const lease = await year(h, client);
      const page = (who = alex, when = now) =>
        loadTenantDeposit(who, lease.id, { client, now: when });
      // In the middle of a lease there is nothing to say.
      expect(await page(alex, d('2026-10-01'))).toBeNull();
      expect(await page(alex, d('2026-12-10'))).toEqual({
        leaseId: lease.id,
        home: 'Maple Court 101',
        sent: null,
        address: null,
      });
      await leave(h, client, lease.id);
      await sayWhere(alex, lease.id, '14 Elm St', options);
      const blind = { what: 'Broken blind', cents: 45_00, roomId: null };
      const id = await saveDeduction(jordan, lease.id, null, blind, options);
      // What the landlord is working on is theirs until it is sent.
      expect(await page()).toMatchObject({ sent: null, address: '14 Elm St' });
      await client.document.create({
        data: {
          ...{ organizationId: h.organizationId, depositDeductionId: id, kind: 'RECEIPT' },
          ...{ name: 'Blinds.pdf', mimeType: 'application/pdf', sizeBytes: 10n },
          storageKey: `org/${h.organizationId}/blinds`,
        },
      });
      await h.storage.put(`org/${h.organizationId}/blinds`, new Uint8Array([1]));
      await send(h, client, lease.id, null);
      expect(await page()).toMatchObject({
        sent: {
          on: now.toISOString(),
          statement: { short: 45_00, deductions: [{ id, cents: 45_00 }] },
          files: { [id]: [{ name: 'Blinds.pdf' }] },
          letter: expect.any(String),
        },
      });
      for (const who of [jordan, await h.resident('Casey Wu')]) expect(await page(who)).toBeNull();
      const stranger = await stayLandlord(client, now);
      expect(await page(stranger.alex)).toBeNull();
    });

    check('have a line for each home it concerns', async (h, client) => {
      const { organizationId, jordan } = h;
      const lease = await year(h, client);
      const lines = async (when = now) =>
        (await depositLines(organizationId, [lease.unitId], { client, now: when })).get(
          lease.unitId,
        );
      const line = (when = now) => depositOf(organizationId, lease.id, { client, now: when });
      const about = { leaseId: lease.id, who: ['Alex Rivera'], short: 0, sent: null };
      // While they live there, only their lease says what is held.
      expect(await lines()).toBeUndefined();
      expect(await line(d('2026-11-15'))).toEqual({
        ...{ ...about, left: null, due: null, cents: 1850_00, recorded: true },
      });
      const early = d('2026-12-10');
      await sayWhere(h.alex, lease.id, '14 Elm St', { client, now: early });
      expect(await drafts(client, h)).toHaveLength(1);
      expect(await lines(early)).toBeUndefined();
      await leave(h, client, lease.id);
      const open = { ...about, left: '2026-12-31', due: '2027-01-30', cents: 1850_00 };
      expect(await lines()).toEqual([open]);
      expect(await line()).toEqual({ ...open, recorded: true });

      await saveDeduction(
        jordan,
        lease.id,
        null,
        { what: 'New floor', cents: 100_00, roomId: null },
        { client, now },
      );
      await send(h, client, lease.id, null);
      const sent = { ...open, due: null, cents: 0, short: 100_00, sent: '2027-01-04' };
      expect(await lines()).toEqual([sent]);
      expect(await line()).toEqual({ ...sent, recorded: true });
      expect(await lines(later(59))).toEqual([sent]);
      // The panel has forgotten it by then, the lease has not.
      expect(await lines(later(61))).toBeUndefined();
      expect(await line(later(400))).toEqual({ ...sent, recorded: true });
      const stranger = await stayLandlord(client, now);
      expect(await depositOf(stranger.organizationId, lease.id, { client, now })).toBeNull();
      expect(
        await depositLines(stranger.organizationId, [lease.unitId], { client, now }),
      ).toHaveProperty('size', 0);
    });

    check('say so when no deposit was ever put on the ledger', async (h, client) => {
      const { organizationId, alex } = h;
      const line = (id: string, when = now) => depositOf(organizationId, id, { client, now: when });
      const lease = await h.lives([alex], '2026-01-01', { deposit: '1500.00', term: 'FIXED' });
      expect(await line(lease.id, d('2026-11-15'))).toMatchObject({
        cents: 1500_00,
        recorded: false,
      });
      const none = await h.lives([alex], '2024-01-01', { deposit: '0' });
      expect(await line(none.id, d('2024-06-01'))).toBeNull();
    });
  });
});
