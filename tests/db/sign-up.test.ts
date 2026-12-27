import { randomUUID } from 'node:crypto';
import type { UserRole } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { authenticateCredentials, CredentialAttemptLimiter } from '@/lib/auth/credentials';
import { WrongPasswordError } from '@/lib/auth/first-password';
import { accountsOf, usersWith } from '@/lib/auth/logins';
import { hashPassword } from '@/lib/auth/password';
import {
  answerMail,
  askForAccount,
  createAccount,
  readSignUp,
  sendSignUp,
  SIGN_UP_TTL_MS,
} from '@/lib/auth/sign-up';
import { connect } from '@/lib/db/connect';
import { rolledBack } from './rolled-back';

const PASSWORD = 'the one long secret';
const ORIGIN = 'https://rentals.example';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('an account of one’s own', () => {
  const database = connect();
  let client = database;
  const check = (name: string, run: () => Promise<void>) =>
    it(name, () =>
      rolledBack(database, async (inner) => {
        client = inner;
        await run();
      }),
    );
  afterAll(() => database.$disconnect());

  const address = (name = 'erin') => `${name}-${randomUUID()}@example.test`;
  const erin = (email: string, company = '') => ({ name: 'Erin Oakes', email, company });
  const ask = async (email: string, company = '') =>
    (await askForAccount(erin(email, company), { client, paced: false }))!;
  const authenticate = (email: string, password: string) =>
    authenticateCredentials(email, password, {
      remoteAddress: 'test',
      limiter: new CredentialAttemptLimiter(),
      findUsers: (one) => usersWith(one, client),
    });
  const create = (token: string, password: string) =>
    createAccount(token, password, { client, authenticate });
  const existing = async (email: string, role: UserRole, passwordHash: string | null) => {
    const { id: organizationId } = await client.organization.create({ data: { name: 'Maple' } });
    const user = await client.user.create({
      data: { organizationId, role, name: 'Erin', email, passwordHash },
    });
    if (role === 'TENANT')
      await client.tenant.create({
        data: { organizationId, name: 'Erin', email, userId: user.id },
      });
    return user;
  };

  check('is there once the link was opened and a password chosen', async () => {
    const email = address();
    const token = await ask(email.toUpperCase(), 'Oakes Homes');
    // Nothing exists until then, and the link's secret is not in the database.
    expect(await client.user.count({ where: { email } })).toBe(0);
    const [kept] = await client.signUp.findMany({ where: { email } });
    expect(JSON.stringify(kept)).not.toContain(token);
    expect(await readSignUp(token, { client })).toMatchObject({ email, known: false });
    expect(await readSignUp(`${token.slice(0, -1)}_`, { client })).toBeNull();
    expect(await readSignUp('', { client })).toBeNull();

    expect(await create(token, 'too short')).toBeNull();
    const identity = await create(token, PASSWORD);
    expect(identity).toMatchObject({ email, name: 'Erin Oakes', role: 'MANAGER' });
    expect(identity).not.toHaveProperty('several');
    expect(
      await client.organization.findUnique({ where: { id: identity!.organizationId } }),
    ).toMatchObject({ name: 'Oakes Homes' });
    expect(await authenticate(email, PASSWORD)).toEqual([identity]);

    // It works once, and so does any other link they were sent.
    expect(await create(token, PASSWORD)).toBeNull();
    expect(await client.signUp.count({ where: { email } })).toBe(0);
  });

  check('goes by the person’s name without a company', async () => {
    const identity = await create(await ask(address()), PASSWORD);
    expect(
      await client.organization.findUnique({ where: { id: identity!.organizationId } }),
    ).toMatchObject({ name: 'Erin Oakes' });
  });

  check('takes the password a tenant or owner has already', async () => {
    const email = address();
    await existing(email, 'TENANT', await hashPassword(PASSWORD));
    const token = await ask(email);
    expect((await answerMail(token, ORIGIN, { client }))!.content.subject).toBe(
      'Finish creating your account',
    );
    expect(await readSignUp(token, { client })).toMatchObject({ known: true });
    await expect(create(token, 'another long secret')).rejects.toThrow(WrongPasswordError);
    const identity = await create(token, PASSWORD);
    expect(identity).toMatchObject({ role: 'MANAGER', several: true });
    expect((await accountsOf(identity!, client)).map(({ role }) => role)).toEqual([
      'MANAGER',
      'TENANT',
    ]);
  });

  check('is not given twice: whoever has one is told by email', async () => {
    const email = address();
    await existing(email, 'MANAGER', await hashPassword(PASSWORD));
    const token = await ask(email);
    const mail = await answerMail(token, ORIGIN, { client });
    expect(mail).toMatchObject({
      recipient: email,
      content: { subject: 'You already have an account', action: { url: `${ORIGIN}/sign-in` } },
    });
    expect(JSON.stringify(mail)).not.toContain(token);
    expect(await readSignUp(token, { client })).toBeNull();
    expect(await create(token, PASSWORD)).toBeNull();
  });

  check('is offered for a day', async () => {
    const now = Date.now();
    const token = (await askForAccount(erin(address()), { client, now }))!;
    expect(await readSignUp(token, { client, now: now + SIGN_UP_TTL_MS - 1 })).not.toBeNull();
    expect(await readSignUp(token, { client, now: now + SIGN_UP_TTL_MS })).toBeNull();
    // What has run out is not kept.
    await askForAccount(erin(address()), { client, now: now + SIGN_UP_TTL_MS });
    expect(
      await client.signUp.count({ where: { expiresAt: { lte: new Date(now + SIGN_UP_TTL_MS) } } }),
    ).toBe(0);
  });

  check(
    'is emailed once a minute and five times a day at most, without what was typed',
    async () => {
      const email = address();
      const send = vi.fn(async (mail: { recipient: string; body: string; html?: string }) => {
        expect(mail.recipient).toBe(email);
        expect(`${mail.body}${mail.html}`).not.toContain('Erin');
        return { status: 'ACCEPTED' as const };
      });
      const now = Date.now();
      const env = { ROCKETRENTAL_APP_URL: ORIGIN };
      const at = (minute: number) =>
        sendSignUp(erin(email), {
          client,
          now: now + minute * 60_000,
          env,
          transport: { name: 'smtp', send },
        });
      for (const minute of [0, 0.5, 1, 2, 3, 4, 5, 60]) await at(minute);
      expect(send).toHaveBeenCalledTimes(5);
      await at(24 * 60 + 1);
      expect(send).toHaveBeenCalledTimes(6);
      const link = /\/sign-up\/([\w-]+)/.exec(send.mock.calls[5]![0].body)![1]!;
      expect(await readSignUp(link, { client, now: now + 25 * 60 * 60_000 })).toMatchObject({
        email,
      });
    },
  );

  it('goes to one of two people with the same link', async () => {
    client = database;
    const email = address();
    const tokens = [await ask(email), await ask(email)];
    const opened = await Promise.all(
      [tokens[0]!, tokens[0]!, tokens[1]!].map((token) => create(token, PASSWORD)),
    );
    const made = opened.filter((one) => one !== null);
    try {
      expect(made).toHaveLength(1);
      expect(await usersWith(email)).toHaveLength(1);
    } finally {
      await database.organization.deleteMany({
        where: { id: { in: made.map(({ organizationId }) => organizationId) } },
      });
    }
  }, 20_000);
});
