import { randomUUID } from 'node:crypto';
import type { PrismaClient, UserRole } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { awaitsSignature, EmailTakenError } from '@/lib/auth/accounts';
import { authenticateCredentials, CredentialAttemptLimiter } from '@/lib/auth/credentials';
import { confirmedEmail } from '@/lib/auth/email-code';
import { accountsOf, joinAccounts, lockEmail, usersWith } from '@/lib/auth/logins';
import {
  askForEmail,
  changePassword,
  confirmEmail,
  tellLoginChanged,
  type SentCode,
} from '@/lib/auth/own-login';
import { hashPassword, verifyPasswordHash } from '@/lib/auth/password';
import {
  createRecoveryStore,
  recoveryUser,
  resetPassword,
  tellTakenBack,
} from '@/lib/auth/recovery';
import { createRecoveryToken, RECOVERY_TOKEN_TTL_MS } from '@/lib/auth/recovery-token';
import { hydrateCurrentSession } from '@/lib/auth/server-session';
import { connect } from '@/lib/db/connect';
import { getLeaseSignStatus, sendLeaseForSignature } from '@/lib/esign/service';
import type { MailChannel, OpenChannel } from '@/lib/mail/channel';
import type { TransportMessage, TransportResult } from '@/lib/notifications/reminder-transport';
import { createDraft, createHome } from './home';
import { meeting } from './meeting';
import { keepsGoing, rolledBack } from './rolled-back';
import { signing } from './signing';
import { whileOpen } from './while-open';

const PASSWORD = 'the one long secret';
const NEW = 'another long secret';
const MINUTE = 60_000;
const TAKEN = 'Someone else signs in with this email.';
const TOO_MANY = 'Too many tries. Try again in 15 minutes.';
const RELOAD = { problems: {}, message: 'Your login has changed since. Reload the page.' };
const origin = 'https://rentals.example';
const mock = { name: 'mock', send: vi.fn() };
const sandbox: OpenChannel = { mode: 'sandbox', origin, transport: mock };
const off: MailChannel = { mode: 'off', reason: 'Email isn’t set up.' };

/** A mail server, and what went through it. */
function server(answer: TransportResult = { status: 'ACCEPTED', providerId: 'one' }) {
  const sent: TransportMessage[] = [];
  return {
    ...{ sent, name: 'smtp' },
    send: async (message: TransportMessage) => {
      sent.push(message);
      return answer;
    },
  };
}
const live = (transport: ReturnType<typeof server>): OpenChannel => ({
  ...{ mode: 'live', origin, transport },
});
const digits = (body: string) => /\b\d{6}\b/.exec(body)![0];
const fresh = (name = 'jordan') => `${name}-${randomUUID()}@example.test`;

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('one’s own login (PostgreSQL)', () => {
  const database = connect();
  let client = database;
  let hash = '';
  // A little later than every row that a test begins with.
  const now = Date.now() + MINUTE;
  let tries = new CredentialAttemptLimiter();
  const check = (name: string, run: () => Promise<void>) =>
    it(name, () =>
      rolledBack(database, async (inner) => {
        client = inner;
        await run();
      }),
    );
  let landlords: string[] = [];
  /** With rows that another connection sees too. */
  const together = (name: string, run: () => Promise<void>) =>
    it(name, async () => {
      client = database;
      landlords = [];
      try {
        await run();
      } finally {
        const where = { organizationId: { in: landlords } };
        await client.emailDelivery.deleteMany({ where });
        await client.user.deleteMany({ where });
        await client.organization.deleteMany({ where: { id: { in: landlords } } });
      }
    });
  beforeEach(async () => {
    vi.stubEnv('ROCKETRENTAL_AUTH_SECRET', 'disposable-test-only-login-signing-secret');
    tries = new CredentialAttemptLimiter();
    hash ||= await hashPassword(PASSWORD);
    return () => vi.unstubAllEnvs();
  });
  afterAll(() => database.$disconnect());

  type Over = { role?: UserRole; email?: string; passwordHash?: string | null; at?: string };
  async function person({
    role = 'MANAGER',
    email = fresh(),
    passwordHash = hash,
    at: given,
  }: Over = {}) {
    const organizationId =
      given ?? (await client.organization.create({ data: { name: 'Mills Homes' } })).id;
    landlords.push(organizationId);
    const { id } = await client.user.create({
      data: {
        ...{ organizationId, role, email, passwordHash, name: 'Jordan Mills' },
        ...(role === 'HELPER' && { areas: ['REPAIRS'] }),
      },
    });
    return { subjectId: id, organizationId, email };
  }
  type Person = Awaited<ReturnType<typeof person>>;
  const row = ({ subjectId: id }: Pick<Person, 'subjectId'>) =>
    client.user.findUniqueOrThrow({
      where: { id },
      include: { tenant: { select: { id: true } } },
    });
  const opens = async (who: Person, password: string) =>
    verifyPasswordHash(password, (await row(who)).passwordHash);
  const mails = (who: Person) =>
    client.emailDelivery.findMany({
      where: { organizationId: who.organizationId },
      orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
    });
  const change = (who: Person, current: string, chosen: string, at = now) =>
    changePassword(who, { current, chosen }, { client, now: at, tries });
  const ask = (
    who: Person,
    email: string,
    channel: MailChannel = sandbox,
    {
      at = now,
      password = PASSWORD,
      neutral = null as ReturnType<typeof server> | null,
      through = client,
    } = {},
  ) => askForEmail(who, { email, password }, channel, { client: through, tries, neutral, now: at });
  const confirm = (who: Person, token: string, code: string, at = now) =>
    confirmEmail(who, { token, code }, { client, tries, now: at });
  /** What a sandbox shows instead of sending it. */
  const sentTo = async (...asked: Parameters<typeof ask>) => {
    const answer = await ask(...asked);
    if (!('sent' in answer)) throw new Error(JSON.stringify(answer));
    return answer.sent as SentCode & { code: string };
  };
  /** Whether a browser that was signed in before still is. */
  const signedIn = async (who: Person, before: Date) =>
    hydrateCurrentSession(
      {
        ...{ subjectId: who.subjectId, organizationId: who.organizationId, role: 'MANAGER' },
        ...{ authVersion: before.getTime(), email: who.email, name: 'Jordan Mills' },
        ...{ issuedAt: 1, expiresAt: 2 },
      },
      await row(who),
    ) !== null;

  describe('a new password', () => {
    check('takes the one they have, and signs every other device out', async () => {
      const jordan = await person();
      const before = await row(jordan);
      const link = createRecoveryToken(before, { now });
      const store = createRecoveryStore(client);
      expect(await recoveryUser(link, { store, now })).not.toBeNull();

      expect(await change(jordan, '', 'short')).toEqual({
        problems: { current: 'Enter your password.', chosen: 'Use at least 12 characters.' },
      });
      expect(await change(jordan, PASSWORD, 'x'.repeat(129))).toEqual({
        problems: { chosen: 'Use no more than 128 characters.' },
      });
      expect(await change(jordan, NEW, 'a third long secret')).toEqual({
        problems: { current: 'That isn’t your password.' },
      });
      expect(await change(jordan, PASSWORD, PASSWORD)).toEqual({
        problems: { chosen: 'That’s your password already.' },
      });
      expect(await row(jordan)).toEqual(before);

      expect(await change(jordan, PASSWORD, NEW)).toEqual({ saved: true });
      expect(await opens(jordan, NEW)).toBe(true);
      expect(await opens(jordan, PASSWORD)).toBe(false);
      expect(await row(jordan)).toEqual({
        ...before,
        passwordHash: expect.any(String),
        updatedAt: new Date(now),
      });
      expect(await signedIn(jordan, before.updatedAt)).toBe(false);
      // Links from before are about the old one.
      expect(await recoveryUser(link, { store, now })).toBeNull();
    });

    check('is another version of the login, also within one moment', async () => {
      const jordan = await person();
      const { updatedAt } = await row(jordan);
      const early = updatedAt.getTime() - MINUTE;
      expect(await change(jordan, PASSWORD, NEW, early)).toEqual({ saved: true });
      expect((await row(jordan)).updatedAt).toEqual(new Date(updatedAt.getTime() + 1));
    });

    check('goes to their accounts that have the same one, and to no others', async () => {
      const email = fresh();
      const jordan = await person({ email });
      const renting = await person({ email: email.toUpperCase(), role: 'OWNER' });
      const apart = await person({ email, passwordHash: await hashPassword(PASSWORD) });
      const invited = await person({ email, passwordHash: null });
      const robin = await person();
      const others = async () => Promise.all([apart, invited, robin].map(row));
      const before = await others();

      expect(await change(jordan, PASSWORD, NEW)).toEqual({ saved: true });
      const [own, same] = [await row(jordan), await row(renting)];
      expect(same).toMatchObject({ passwordHash: own.passwordHash, updatedAt: own.updatedAt });
      expect(await others()).toEqual(before);
    });

    check('can’t be guessed at', async () => {
      const [jordan, robin] = [await person(), await person()];
      const wrong = { problems: { current: 'That isn’t your password.' } };
      const locked = { problems: { current: TOO_MANY } };
      for (let n = 0; n < 4; n++) expect(await change(jordan, 'a guess', NEW)).toEqual(wrong);
      // Whoever knows it begins again at nothing.
      expect(await change(jordan, PASSWORD, PASSWORD)).not.toEqual(wrong);
      for (let n = 0; n < 5; n++) expect(await change(jordan, 'a guess', NEW)).toEqual(wrong);
      expect(await change(jordan, PASSWORD, NEW)).toEqual(locked);
      // There is only one count for both forms, and each has their own.
      expect(await ask(jordan, fresh())).toEqual({ problems: { password: TOO_MANY } });
      expect(await change(robin, PASSWORD, NEW)).toEqual({ saved: true });
      expect(await change(jordan, PASSWORD, NEW, now + 15 * MINUTE - 1)).toEqual(locked);
      expect(await change(jordan, PASSWORD, NEW, now + 15 * MINUTE)).toEqual({ saved: true });
    });

    check('is only for the team, and only where there is one', async () => {
      for (const role of ['OWNER', 'TENANT', 'ADMIN'] as const) {
        const someone = await person({ role });
        expect(await change(someone, PASSWORD, NEW), role).toEqual(RELOAD);
        expect(await ask(someone, fresh()), role).toEqual(RELOAD);
        expect(await confirm(someone, 'token', '123456'), role).toEqual(RELOAD);
        expect(await opens(someone, PASSWORD)).toBe(true);
      }
      const invited = await person({ passwordHash: null });
      expect(await change(invited, PASSWORD, NEW)).toEqual(RELOAD);
      const jordan = await person();
      const elsewhere = { ...jordan, organizationId: invited.organizationId };
      expect(await change(elsewhere, PASSWORD, NEW)).toEqual(RELOAD);
      expect(await change(await person({ role: 'HELPER' }), PASSWORD, NEW)).toEqual({
        saved: true,
      });
    });

    together('is one of two, when two are chosen at once', async () => {
      const jordan = await person();
      const chosen = ['the first long secret', 'the second long secret'];
      const answers = await Promise.all(chosen.map((one) => change(jordan, PASSWORD, one)));
      const won = answers.findIndex((answer) => 'saved' in answer);
      expect(answers.filter((answer) => 'saved' in answer)).toHaveLength(1);
      expect(await opens(jordan, chosen[won]!)).toBe(true);
    });

    together('goes to an account that gets the same one at that moment, too', async () => {
      const [jordan, renting] = [await person(), await person({ passwordHash: null })];
      const { passwordHash } = await row(jordan);
      const answer = await whileOpen(
        client,
        (tx) => lockEmail(tx, jordan.email),
        () => change(jordan, PASSWORD, NEW),
        (tx) =>
          tx.user.update({
            where: { id: renting.subjectId },
            data: { email: jordan.email, passwordHash },
          }),
      );
      expect(answer).toEqual({ saved: true });
      expect(await opens(renting, NEW)).toBe(true);
    });
  });

  describe('a new email', () => {
    check('is theirs once its code comes back', async () => {
      const email = fresh();
      const jordan = await person({ email });
      const renting = await person({ email, role: 'OWNER' });
      const [before, elsewhere] = [await row(jordan), await row(renting)];
      const next = fresh('new');

      const sent = await sentTo(jordan, ` ${next.toUpperCase()} `);
      expect(sent).toEqual({
        ...{ email: next, signing: false, token: expect.any(String) },
        code: expect.stringMatching(/^\d{6}$/),
      });
      expect(await row(jordan)).toEqual(before);
      // A sandbox shows it, so whoever looks at its emails doesn't have to.
      const [mail] = await mails(jordan);
      expect(mail).toMatchObject({
        ...{ kind: 'EMAIL_CODE', recipient: next, status: 'RECORDED' },
        subject: 'Confirm your new email',
      });
      expect(mail!.body).toContain(sent.code);
      expect(mail!.body).not.toContain('Jordan');

      const [head, tail] = [sent.code.slice(0, 3), sent.code.slice(3)];
      expect(await confirm(jordan, sent.token, ` ${head} ${tail}\u00a0`)).toEqual({
        saved: { email: next },
      });
      expect(await row(jordan)).toEqual({
        ...before,
        ...{ email: next, updatedAt: new Date(now) },
        emailChange: { before: email, at: now, to: next },
      });
      expect(await signedIn(jordan, before.updatedAt)).toBe(false);
      // At other landlords they are who they were.
      expect(await row(renting)).toEqual(elsewhere);
      // It works once.
      expect(await confirm(jordan, sent.token, sent.code)).toEqual({
        problems: { code: 'This code no longer works. Send another one.' },
      });
    });

    check('has to be an email, and another one', async () => {
      const jordan = await person();
      const problem = async (email: string, password = PASSWORD) =>
        (await ask(jordan, email, sandbox, { password })) as object;
      expect(await problem(' ', '')).toEqual({
        problems: { email: 'Enter your new email.', password: 'Enter your password.' },
      });
      for (const wrong of [
        'jordan',
        'jordan@',
        'jordan@home',
        'a b@example.test',
        'é@example.test',
      ])
        expect(await problem(wrong), wrong).toEqual({
          problems: { email: 'Enter a valid email address.' },
        });
      expect(await problem(` ${jordan.email.toUpperCase()}`)).toEqual({
        problems: { email: 'That’s your email already.' },
      });
      expect(await problem(fresh(), 'a guess')).toEqual({
        problems: { password: 'That isn’t your password.' },
      });
      expect(await mails(jordan)).toEqual([]);
    });

    check('isn’t anybody else’s at this landlord', async () => {
      const jordan = await person();
      const at = jordan.organizationId;
      const robin = await person({ at, role: 'HELPER', passwordHash: null });
      const tess = await person({ at, role: 'TENANT' });
      await client.tenant.create({
        data: { organizationId: at, name: 'Tess', userId: tess.subjectId },
      });
      const gone = await person({ at, role: 'TENANT' });
      for (const { email } of [robin, tess])
        for (const channel of [sandbox, off, live(server())])
          expect(await ask(jordan, email.toUpperCase(), channel, { neutral: server() })).toEqual({
            problems: { email: TAKEN },
          });
      expect(await mails(jordan)).toEqual([]);

      // What was signed with it names the login of a tenant who is gone. Their email is free again.
      const sent = await sentTo(jordan, gone.email);
      expect(await confirm(jordan, sent.token, sent.code)).toEqual({
        saved: { email: gone.email },
      });
      expect(await row(gone)).toMatchObject({
        email: `${gone.subjectId}@removed.invalid`,
        passwordHash: null,
      });

      // Somebody gets it while the code is on its way.
      const next = fresh('new');
      const late = await sentTo(jordan, next, sandbox, { at: now + 1 });
      await person({ at, role: 'HELPER', email: next, passwordHash: null });
      const { problems } = (await confirm(jordan, late.token, late.code, now + 2)) as {
        problems: object;
      };
      expect(problems).toEqual({ code: TAKEN });
      expect((await row(jordan)).email).toBe(gone.email);
    });

    check('leads nobody into an account at another landlord', async () => {
      const [jordan, casey] = [await person(), await person({ role: 'TENANT' })];
      await client.tenant.create({
        data: { organizationId: casey.organizationId, name: 'Casey', userId: casey.subjectId },
      });
      const taken = { problems: { email: TAKEN } };
      // A sandbox shows the code, no emails means no code, and a mail server of their own can be read.
      const own = server();
      for (const channel of [sandbox, off, live(own)])
        expect(await ask(jordan, casey.email, channel)).toEqual(taken);
      expect(own.sent).toEqual([]);
      // Nor does one for everybody help where nothing goes through it.
      const idle = server();
      for (const channel of [sandbox, off])
        expect(await ask(jordan, casey.email, channel, { neutral: idle })).toEqual(taken);
      expect(await sentTo(jordan, fresh(), sandbox, { neutral: idle })).toHaveProperty('code');
      expect(idle.sent).toEqual([]);

      // Whoever reads what goes through the one for everybody is Casey.
      const neutral = server();
      const sent = await sentTo(jordan, casey.email, live(own), { neutral });
      expect(own.sent).toEqual([]);
      expect(neutral.sent).toMatchObject([{ recipient: casey.email }]);
      const code = digits(neutral.sent[0]!.body);
      expect(await confirm(jordan, sent.token, code)).toEqual({ saved: { email: casey.email } });

      // Somebody opens an account with it while a code is on its way that says nothing.
      const [robin, next] = [await person(), fresh('new')];
      const shown = await sentTo(robin, next);
      await person({ email: next });
      expect(await confirm(robin, shown.token, shown.code)).toEqual({ problems: { code: TAKEN } });
      // A tenant's login elsewhere, whose tenant is gone, is nobody's any more.
      const { email } = await person({ role: 'TENANT' });
      expect(await ask(robin, email, off)).toMatchObject({ saved: { email } });
    });

    check('is asked for by an email, whose reader alone knows the code', async () => {
      const jordan = await person();
      const [neutral, next] = [server(), fresh('new')];
      const sent = await sentTo(jordan, next, live(server()), { neutral });
      expect(sent).not.toHaveProperty('code');
      const [message] = neutral.sent;
      expect(message).toMatchObject({
        ...{ recipient: next, subject: 'Confirm your new email', senderName: 'RocketRental' },
        replyTo: undefined,
      });
      const code = digits(message!.body);
      expect(message!.html).toContain(code);
      const [kept] = await mails(jordan);
      expect(kept).toMatchObject({ kind: 'EMAIL_CODE', status: 'ACCEPTED', html: null });
      expect(kept!.body).toContain('(private code)');
      expect(JSON.stringify([kept, sent])).not.toContain(code);
      expect(await confirm(jordan, sent.token, code)).toEqual({ saved: { email: next } });
    });

    check('is changed at once where no emails go out', async () => {
      const jordan = await person();
      const next = fresh('new');
      expect(await ask(jordan, next, off, { password: 'a guess' })).toEqual({
        problems: { password: 'That isn’t your password.' },
      });
      expect(await ask(jordan, next.toUpperCase(), off)).toEqual({
        saved: { email: next, signing: false },
      });
      expect(await row(jordan)).toMatchObject({ email: next, updatedAt: new Date(now) });
      expect(await mails(jordan)).toEqual([]);
    });

    check('gets one code a minute, and each goes with its own form', async () => {
      const jordan = await person();
      const next = fresh('new');
      const first = await sentTo(jordan, next);
      const soon = { problems: { email: 'Just sent. Try again in a minute.' } };
      expect(await ask(jordan, next, sandbox, { at: now + 1 })).toEqual(soon);
      // A slip in the address is put right without waiting.
      await sentTo(jordan, fresh('other'), sandbox, { at: now + 2 });
      // How long ago is told by the clock of the database.
      await client.emailDelivery.updateMany({ data: { sentAt: new Date(now - 2 * MINUTE) } });
      const second = await sentTo(jordan, next, sandbox, { at: now + MINUTE });
      const wrong = { problems: { code: 'That isn’t the code.' } };
      if (first.code !== second.code) {
        expect(await confirm(jordan, second.token, first.code)).toEqual(wrong);
        expect(await confirm(jordan, first.token, second.code)).toEqual(wrong);
      }
      expect(await confirm(jordan, first.token, first.code)).toEqual({ saved: { email: next } });
    });

    check('says when the code can’t have arrived, and goes on when it may have', async () => {
      const jordan = await person();
      const failed = server({ status: 'FAILED', errorCode: 'SMTP_RECIPIENT' });
      expect(await ask(jordan, fresh('new'), live(failed))).toEqual({
        problems: {
          email: 'The code couldn’t be sent. The mail server refused the address.',
        },
      });
      const unsure = server({ status: 'UNCERTAIN', errorCode: 'PROVIDER_TIMEOUT' });
      const next = fresh('new');
      const sent = await sentTo(jordan, next, live(unsure));
      const code = digits(unsure.sent[0]!.body);
      expect(await confirm(jordan, sent.token, code)).toEqual({ saved: { email: next } });
    });

    check('takes five guesses at the code, for a quarter of an hour', async () => {
      const jordan = await person();
      const sent = await sentTo(jordan, fresh('new'));
      const guess = sent.code === '123456' ? '123457' : '123456';
      const answer = async (...given: Parameters<typeof confirm>) =>
        ((await confirm(...given)) as { problems: { code: string } }).problems.code;
      expect(await answer(jordan, sent.token, ' ')).toBe('Enter the code.');
      for (let n = 0; n < 5; n++)
        expect(await answer(jordan, sent.token, guess)).toBe('That isn’t the code.');
      expect(await answer(jordan, sent.token, sent.code)).toBe(TOO_MANY);
      const end = now + RECOVERY_TOKEN_TTL_MS;
      const old = 'This code no longer works. Send another one.';
      expect(await answer(jordan, sent.token, sent.code, end)).toBe(old);
      // Nor does it work for a login that has another password by now.
      tries = new CredentialAttemptLimiter();
      expect(await change(jordan, PASSWORD, NEW)).toEqual({ saved: true });
      expect(await answer(jordan, sent.token, sent.code)).toBe(old);
      expect((await row(jordan)).email).toBe(jordan.email);
    });

    check('counts guesses anew once one was right', async () => {
      const jordan = await person();
      for (const name of ['one', 'two']) {
        const sent = await sentTo(jordan, fresh(name));
        const guess = sent.code === '123456' ? '123457' : '123456';
        const wrong = { problems: { code: 'That isn’t the code.' } };
        for (let n = 0; n < 4; n++) expect(await confirm(jordan, sent.token, guess)).toEqual(wrong);
        expect(await confirm(jordan, sent.token, sent.code)).toHaveProperty('saved');
      }
    });

    together('goes to one of two who want it at the same moment', async () => {
      const jordan = await person();
      const robin = await person({ at: jordan.organizationId, role: 'HELPER' });
      const next = fresh('new');
      const answer = await whileOpen(
        client,
        async (tx) => {
          await lockEmail(tx, next);
          await tx.user.update({ where: { id: robin.subjectId }, data: { email: next } });
        },
        () => ask(jordan, next, off),
      );
      expect(answer).toEqual({ problems: { email: TAKEN } });
      expect((await row(jordan)).email).toBe(jordan.email);
    });

    together('gives way to another change of the login at the same moment', async () => {
      const jordan = await person();
      const sent = await sentTo(jordan, fresh('new'));
      const { subjectId: id } = jordan;
      const answer = await whileOpen(
        client,
        (tx) => tx.user.update({ where: { id }, data: { role: 'HELPER', areas: ['MONEY'] } }),
        () => confirm(jordan, sent.token, sent.code),
      );
      expect(answer).toEqual(RELOAD);
      expect((await row(jordan)).email).toBe(jordan.email);
    });

    together('gets no code that isn’t sent, also when asked for twice at once', async () => {
      const [jordan, next, neutral] = [await person(), fresh('new'), server()];
      // Neither sees that another one is on its way.
      const haveLooked = meeting(2);
      const through = client.$extends({
        query: {
          emailDelivery: {
            async findMany({ args, query }) {
              const before = await query(args);
              await haveLooked();
              return before;
            },
          },
        },
      }) as unknown as PrismaClient;
      const twice = await Promise.all(
        [1, 2].map(() => ask(jordan, next, live(server()), { neutral, through })),
      );
      const tokens = twice.flatMap((answer) => ('sent' in answer ? answer.sent.token : []));
      expect([tokens.length, neutral.sent.length]).toEqual([2, 2]);
      const codes = neutral.sent.map(({ body }) => digits(body));
      const fits = await Promise.all(
        tokens.map(async (token) => {
          const login = await row(jordan);
          return codes.some(
            (code) => typeof confirmedEmail(token, code, login, { now }) !== 'string',
          );
        }),
      );
      expect(fits).not.toContain(false);
    });

    check('asks for new signatures on a lease that names the old one', async () => {
      const home = await createHome(client);
      const { organizationId, property } = home;
      const jordan = await person({ at: organizationId });
      await client.property.update({
        where: { id: property.id },
        data: { ownerId: jordan.subjectId },
      });
      const { leaseId } = await createDraft(client, home);
      expect(await sentTo(jordan, fresh('one'))).toMatchObject({ signing: false });
      await sendLeaseForSignature(organizationId, leaseId, client);
      const status = async () => (await getLeaseSignStatus(organizationId, leaseId, client)).status;
      expect(await status()).toBe('SENT');

      const sent = await sentTo(jordan, fresh('two'));
      expect(sent.signing).toBe(true);
      expect(await status()).toBe('SENT');
      expect(await confirm(jordan, sent.token, sent.code)).toMatchObject({ saved: {} });
      expect(await status()).toBe('NOT_SENT');
      // It doesn't wait for anybody else.
      const robin = await person({ at: organizationId, role: 'HELPER' });
      expect(await ask(robin, fresh('three'), off)).toMatchObject({ saved: { signing: false } });
    });

    check('knows for how long a lease waits for signatures', async () => {
      const home = await createHome(client);
      const { organizationId, owner, tenant, account } = home;
      const { leaseId } = await createDraft(client, home);
      const waits = () =>
        Promise.all(
          [{ userId: owner.id }, { tenantId: tenant.id }].map((signer) =>
            awaitsSignature(organizationId, signer, client),
          ),
        );
      expect(await waits()).toEqual([false, false]);
      await sendLeaseForSignature(organizationId, leaseId, client);
      expect(await waits()).toEqual([true, true]);

      // Nobody signs one that is over, or a copy that was replaced.
      const where = { id: leaseId };
      await client.lease.update({ where, data: { status: 'ENDED' } });
      expect(await waits()).toEqual([false, false]);
      await client.lease.update({ where, data: { status: 'DRAFT' } });
      const replaced = { supersededAt: new Date(now) };
      await client.leaseAgreement.updateMany({ where: { leaseId }, data: replaced });
      expect(await waits()).toEqual([false, false]);
      await sendLeaseForSignature(organizationId, leaseId, client);
      expect(await waits()).toEqual([true, true]);

      const { session, sign } = signing(client, organizationId);
      await sign(leaseId, await session(account, tenant.id));
      expect(await waits()).toEqual([true, true]);
      await sign(leaseId, await session(owner));
      expect(await waits()).toEqual([false, false]);
    });
  });

  describe('a changed login', () => {
    type Told = Parameters<typeof tellLoginChanged>[0];
    /** Another email without a code, and who hears of it. The link leads to where it is taken back. */
    async function moves(who: Person, email: string, at = now, password = PASSWORD) {
      const { email: had, updatedAt } = await row(who);
      expect(await ask(who, email, off, { at, password })).toMatchObject({ saved: { email } });
      const [neutral, own] = [server(), server()];
      const { subjectId, organizationId } = who;
      const about: Told = {
        ...{ subjectId, organizationId, name: 'Jordan Mills' },
        ...{ email: had, authVersion: updatedAt.getTime() },
      };
      await tellLoginChanged(about, email, live(own), { client, now: at, neutral });
      const link = /\/recover\/([\w.-]+)/.exec(neutral.sent[0]?.body ?? '')?.[1];
      return { link: link!, told: neutral.sent, own: own.sent };
    }
    const store = () => createRecoveryStore(client);
    const opened = (link: string, at = now) => recoveryUser(link, { store: store(), now: at });
    const takeBack = (link: string, at = now, password = 'a third long secret') =>
      resetPassword(link, password, { store: store(), now: at });
    const WEEK = 7 * 24 * 60 * MINUTE;

    check('is taken back by the email they had, whatever else was changed', async () => {
      const email = fresh();
      const jordan = await person({ email });
      const renting = await person({ email, role: 'OWNER' });
      const invited = await person({ email, passwordHash: null });
      const theirs = fresh('thief');
      const { link, told, own } = await moves(jordan, theirs);
      expect(told).toMatchObject([{ recipient: email, subject: 'Your email was changed' }]);
      expect(told[0]!.body).toContain(`You sign in to RocketRental with ${theirs} from now on.`);
      expect(told[0]!.body).toContain('Take back my email:');
      // Whoever has the link gets in, so neither the landlord's server nor our copy has it.
      expect(own).toEqual([]);
      const [kept] = await mails(jordan);
      expect(kept).toMatchObject({ kind: 'LOGIN_CHANGED', recipient: email });
      expect(kept!.body).toContain('(private link)');
      expect(kept!.body).not.toContain(link);

      expect(await change(jordan, PASSWORD, NEW, now + 1)).toEqual({ saved: true });
      const before = await row(jordan);
      expect(await opened(link, now + WEEK - 1)).toMatchObject({ email: theirs, back: email });
      expect(await opened(link, now + WEEK)).toBeNull();
      expect(await takeBack(link, now + WEEK)).toBe(false);
      expect(await takeBack(link, now + 2, 'short')).toBe(false);
      const loses = (await opened(link, now + 2))!;
      expect(await takeBack(link, now + 2)).toBe(true);
      expect(await row(jordan)).toEqual({
        ...before,
        ...{ email, emailChange: null },
        ...{ passwordHash: expect.any(String), updatedAt: new Date(now + 2) },
      });
      expect(await opens(jordan, 'a third long secret')).toBe(true);
      expect(await signedIn(jordan, before.updatedAt)).toBe(false);
      // The password they had was known to somebody else, and opened this one too.
      expect(await opens(renting, 'a third long secret')).toBe(true);
      expect(await row(invited)).toMatchObject({ passwordHash: null });
      // It works once.
      expect(await opened(link, now + 3)).toBeNull();
      expect(await takeBack(link, now + 3)).toBe(false);

      // The other side hears of it, and gets no way back in.
      const deliver = vi.fn(async (mail: object) => mail);
      await tellTakenBack(loses, deliver);
      expect(deliver).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ kind: 'LOGIN_CHANGED', recipient: theirs }),
      );
      expect(JSON.stringify(deliver.mock.calls)).toContain(`with ${email} from now on`);
      expect(JSON.stringify(deliver.mock.calls)).not.toContain('/recover');
      const { back, ...unchanged } = loses;
      expect(back).toBe(email);
      await tellTakenBack(unchanged, deliver);
      expect(deliver).toHaveBeenCalledOnce();
    });

    check('is taken back to where it began, however often it was changed', async () => {
      const jordan = await person();
      const [second, third] = [fresh('second'), fresh('third')];
      const first = await moves(jordan, second);
      const next = await moves(jordan, third, now + MINUTE);
      // Only the email they really had gets a link, and the one in between hears of it.
      expect(next.told.map(({ recipient }) => recipient)).toEqual([jordan.email]);
      expect(next.own.map(({ recipient }) => recipient)).toEqual([second]);
      expect(next.own[0]!.body).toContain('somebody else knows your password');
      expect(next.own[0]!.body).not.toContain('/recover');
      for (const link of [first.link, next.link])
        expect(await opened(link, now + WEEK - 1)).toMatchObject({ back: jordan.email });
      // A second change makes the week no longer.
      expect(await opened(next.link, now + WEEK)).toBeNull();
      expect(await takeBack(next.link, now + WEEK - 1)).toBe(true);
      expect(await opened(first.link, now + WEEK - 1)).toBeNull();
      expect((await row(jordan)).email).toBe(jordan.email);
    });

    check('begins anew a week later, and is over once they go back themselves', async () => {
      const jordan = await person();
      const [second, third] = [fresh('second'), fresh('third')];
      const first = await moves(jordan, second);
      const next = await moves(jordan, third, now + WEEK);
      expect(next.told.map(({ recipient }) => recipient)).toEqual([second]);
      expect(await opened(first.link, now + WEEK)).toBeNull();
      expect(await opened(next.link, now + WEEK)).toMatchObject({ back: second });

      const last = await moves(jordan, second, now + WEEK + MINUTE);
      expect(last.told).toEqual([]);
      expect(last.own).toMatchObject([{ recipient: third }]);
      expect((await row(jordan)).emailChange).toBeNull();
      expect(await opened(next.link, now + WEEK + MINUTE)).toBeNull();
    });

    check('stays with whoever a manager has given it to since', async () => {
      const jordan = await person();
      const { link } = await moves(jordan, fresh('new'));
      const casey = { email: fresh('casey'), passwordHash: hash };
      await client.user.update({ where: { id: jordan.subjectId }, data: casey });
      expect(await opened(link)).toBeNull();
      expect(await takeBack(link)).toBe(false);
      expect(await row(jordan)).toMatchObject(casey);
    });

    check('can’t be taken back while somebody else here has that email', async () => {
      const jordan = await person();
      const next = fresh('new');
      const { link } = await moves(jordan, next);
      const { organizationId: at, email } = jordan;
      const robin = await person({ at, email, role: 'HELPER', passwordHash: null });
      await expect(takeBack(link)).rejects.toThrow(new EmailTakenError(TAKEN));
      expect((await row(jordan)).email).toBe(next);
      await client.user.delete({ where: { id: robin.subjectId } });
      expect(await takeBack(link)).toBe(true);
    });

    check('gives no link away that says something else', async () => {
      const [jordan, robin] = [await person(), await person()];
      const { link } = await moves(jordan, fresh('new'));
      await moves(robin, fresh('new'));
      const [payload, signature] = link.split('.') as [string, string];
      const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
      expect(JSON.stringify(claims)).not.toContain('@');
      const forged = (over: object) =>
        `${Buffer.from(JSON.stringify({ ...claims, ...over })).toString('base64url')}.${signature}`;
      expect(await opened(forged({}))).not.toBeNull();
      const { subjectId, organizationId } = robin;
      for (const over of [
        { subjectId, organizationId },
        { purpose: 'password-reset' },
        { purpose: 'account-invite' },
        { issuedAt: now + 1, expiresAt: now + 1 + WEEK },
      ])
        expect(await opened(forged(over), now + 2), JSON.stringify(over)).toBeNull();
      // One to reset a password is none to get an email back.
      const reset = createRecoveryToken(await row(jordan), { now });
      expect(await opened(reset)).not.toHaveProperty('back');
    });

    check('is told through a landlord’s own mail server where there is no other', async () => {
      const jordan = await person();
      const { updatedAt } = await row(jordan);
      const next = fresh('new');
      expect(await ask(jordan, next, off)).toMatchObject({ saved: { email: next } });
      const about = { ...jordan, name: 'Jordan Mills', authVersion: updatedAt.getTime() };
      const own = server();
      await tellLoginChanged(about, next, live(own), { client, now, neutral: null });
      expect(own.sent).toMatchObject([{ recipient: jordan.email }]);
      const link = /\/recover\/([\w.-]+)/.exec(own.sent[0]!.body)![1]!;
      expect(await opened(link)).toMatchObject({ back: jordan.email });
    });

    check('is told to the email they had', async () => {
      const jordan = await person();
      const about = { ...jordan, name: 'Jordan Mills', authVersion: 17 };
      const transport = server();
      const options = { client: keepsGoing(client), neutral: null };
      await tellLoginChanged(about, 'jordan@new.example', live(transport), options);
      // Asked once more, it isn't told twice.
      await tellLoginChanged(about, 'jordan@new.example', live(transport), options);
      await tellLoginChanged({ ...about, authVersion: 18 }, null, live(transport), options);
      expect(transport.sent).toMatchObject([
        { recipient: jordan.email, subject: 'Your email was changed' },
        { recipient: jordan.email, subject: 'Your password was changed' },
      ]);
      const [email, password] = transport.sent.map(({ body }) => body);
      expect(email).toContain('jordan@new.example');
      expect(email).toContain('Hello Jordan Mills,');
      expect(email).toContain('If this wasn’t you');
      expect(password).toContain(`${origin}/recover`);
      expect(await mails(jordan)).toMatchObject([
        { kind: 'LOGIN_CHANGED', status: 'ACCEPTED' },
        { kind: 'LOGIN_CHANGED', status: 'ACCEPTED' },
      ]);
    });
  });

  describe('accounts that one password opens', () => {
    const authenticate = (email: string, password: string) =>
      authenticateCredentials(email, password, {
        remoteAddress: 'test',
        limiter: new CredentialAttemptLimiter(),
        findUsers: (one) => usersWith(one, client),
      });

    check('find each other once somebody has signed in with it', async () => {
      const email = fresh();
      const own = await person({ email });
      const same = await person({
        ...{ email, role: 'OWNER', passwordHash: await hashPassword(PASSWORD) },
      });
      const apart = await person({ email, passwordHash: await hashPassword(NEW) });
      // That one was changed at the very moment another was says nothing about it.
      const ids = [same, apart].map(({ subjectId }) => subjectId);
      const data = { updatedAt: new Date(now) };
      await client.user.updateMany({ where: { id: { in: ids } }, data });
      const before = await Promise.all([own, same, apart].map(row));
      const accounts = await authenticate(email, PASSWORD);
      expect(accounts.map(({ subjectId }) => subjectId)).toEqual([own.subjectId, same.subjectId]);
      expect(await accountsOf(accounts[0]!, client)).toHaveLength(1);

      await joinAccounts(accounts, client);
      for (const account of accounts) expect(await accountsOf(account, client)).toEqual(accounts);
      const [first, second, third] = await Promise.all([own, same, apart].map(row));
      expect([first, third]).toEqual([before[0], before[2]]);
      expect(second).toEqual({ ...before[1], passwordHash: first!.passwordHash });
      expect(await signedIn(same, before[1]!.updatedAt)).toBe(true);
    });

    check('stay apart when one has another password by then', async () => {
      const email = fresh();
      const [own, same] = [
        await person({ email }),
        await person({ email, passwordHash: await hashPassword(PASSWORD) }),
      ];
      const accounts = await authenticate(email, PASSWORD);
      expect(accounts).toHaveLength(2);
      expect(await change(same, PASSWORD, NEW)).toEqual({ saved: true });
      await joinAccounts(accounts, client);
      expect(await opens(same, NEW)).toBe(true);
      await joinAccounts([...accounts].reverse(), client);
      expect(await opens(own, PASSWORD)).toBe(true);
      // One is nothing to join.
      await joinAccounts(accounts.slice(0, 1), client);
      await joinAccounts([], client);
    });
  });
});
