import { randomUUID } from 'node:crypto';
import { PrismaClient, type UserRole } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acceptInvite,
  AccountError,
  inviteTenant,
  inviteUrl,
  landingPage,
  readInvite,
  tenantLogin,
  tenantsWithTakenEmail,
} from '@/lib/auth/accounts';
import { authenticateCredentials } from '@/lib/auth/credentials';
import { emailIs } from '@/lib/auth/email';
import { hashPassword } from '@/lib/auth/password';
import { createRecoveryStore, sendPasswordRecovery } from '@/lib/auth/recovery';
import { hydrateCurrentSession } from '@/lib/auth/server-session';
import type { OpenChannel } from '@/lib/mail/channel';
import { updateTenant } from '@/lib/tenants/service';
import { rolledBack } from './rolled-back';

const HOUR = 3_600_000;
const channel: OpenChannel = {
  mode: 'sandbox',
  origin: 'http://localhost:3000',
  transport: { name: 'mock', send: vi.fn() },
};

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('tenant logins in PostgreSQL', () => {
  const database = new PrismaClient();
  let client = database;
  const check = (name: string, run: () => Promise<void>) =>
    it(name, () =>
      rolledBack(database, async (inner) => {
        client = inner;
        await run();
      }),
    );
  beforeEach(() => {
    vi.stubEnv('ROCKETRENTAL_AUTH_SECRET', 'disposable-test-only-invite-signing-secret');
    return () => vi.unstubAllEnvs();
  });
  afterAll(() => database.$disconnect());

  async function office() {
    const suffix = randomUUID().slice(0, 8);
    const organizationId = `logins-${suffix}`;
    await client.organization.create({ data: { id: organizationId, name: 'Harbor Homes' } });
    const at = (name: string) => `${name}-${suffix}@example.test`;
    const user = (name: string, role: UserRole, passwordHash: string | null = null) =>
      client.user.create({
        data: { organizationId, role, name, email: at(name), passwordHash },
      });
    const tenant = (name: string, email: string | null = at(name), userId?: string) =>
      client.tenant.create({ data: { organizationId, name, email, userId } });
    const manager = await user('jordan', 'MANAGER', 'scrypt$hash');
    const sender = { organizationId, subjectId: manager.id, name: 'Jordan', email: manager.email };
    /** The link in the last email to somebody. */
    const link = async (recipient: string, kind = 'ACCOUNT_INVITE') => {
      const { body } = await client.emailDelivery.findFirstOrThrow({
        where: { organizationId, recipient, kind },
        orderBy: { sentAt: 'desc' },
      });
      return /\/(?:welcome|recover)\/([\w.-]+)/.exec(body)![1]!;
    };
    return {
      organizationId,
      at,
      user,
      tenant,
      manager,
      sender,
      link,
      invite: (tenantId: string, options: { move?: boolean; now?: number } = {}) =>
        inviteTenant(sender, tenantId, channel, { client, ...options }),
      login: (tenantId: string, now?: number) =>
        tenantLogin(organizationId, tenantId, { client, now }),
      save: (tenantId: string, name: string, email: string | null) =>
        updateTenant(
          organizationId,
          tenantId,
          {
            name,
            email,
            phone: null,
            emailRemindersEnabled: true,
            smsRemindersEnabled: false,
            emergencyContactName: null,
            emergencyContactPhone: null,
            emergencyContactRelationship: null,
          } as Parameters<typeof updateTenant>[2],
          client,
        ),
    };
  }

  check('take a tenant from nothing to signed in, once', async () => {
    const o = await office();
    const alex = await o.tenant('alex');
    expect(await o.login(alex.id)).toMatchObject({ state: 'none', email: null, mail: null });
    const mail = await o.invite(alex.id);
    expect(mail).toMatchObject({ kind: 'ACCOUNT_INVITE', recipient: o.at('alex') });
    expect(mail.html).toContain('Set up your login');
    expect(await o.login(alex.id)).toMatchObject({
      state: 'invited',
      email: o.at('alex'),
      mail: { state: 'kept', id: mail.id },
      expired: false,
    });
    // An account nobody has opened lets nobody in, with whatever password.
    const signIn = (password: string) =>
      authenticateCredentials(o.at('alex').toUpperCase(), password, {
        remoteAddress: randomUUID(),
        findUsers: (email) =>
          client.user.findMany({
            where: { email: emailIs(email) },
            include: { tenant: { select: { id: true } } },
          }),
      });
    expect(await signIn('')).toBeNull();
    expect(await signIn('long enough secret')).toBeNull();

    // An applicant who became a tenant has them off, and gets the choice with the login.
    const reminders = async () =>
      (await client.tenant.findUniqueOrThrow({ where: { id: alex.id } })).emailRemindersEnabled;
    await client.tenant.update({ where: { id: alex.id }, data: { emailRemindersEnabled: false } });
    const token = await o.link(o.at('alex'));
    expect(await readInvite(token, { client })).toMatchObject({
      used: false,
      user: { email: o.at('alex'), tenant: { id: alex.id } },
    });
    expect(await acceptInvite(token, 'too short', { client })).toBeNull();
    expect(await reminders()).toBe(false);
    const identity = await acceptInvite(token, 'long enough secret', { client });
    expect(identity).toMatchObject({ role: 'TENANT', tenantId: alex.id, email: o.at('alex') });
    expect(await signIn('long enough secret')).toMatchObject({ subjectId: identity!.subjectId });
    expect(await o.login(alex.id)).toMatchObject({ state: 'active', mail: null });
    expect(await reminders()).toBe(true);

    // Used up: it still says whose it was, and sets nothing.
    expect(await acceptInvite(token, 'another long secret', { client })).toBeNull();
    expect(await readInvite(token, { client })).toMatchObject({ used: true });
    expect(await signIn('another long secret')).toBeNull();
    await expect(o.invite(alex.id)).rejects.toThrow('They already have a login.');
  });

  check('are not promised by an email that never left', async () => {
    const o = await office();
    const alex = await o.tenant('alex');
    const answer = vi.fn(async () => ({ status: 'FAILED' as const, errorCode: 'SMTP_SIGN_IN' }));
    const live: OpenChannel = {
      ...channel,
      mode: 'live',
      transport: { name: 'smtp', send: answer },
    };
    const start = Date.now();
    const invite = (seconds: number) =>
      inviteTenant(o.sender, alex.id, live, { client, now: start + seconds * 1000 });
    await invite(0);
    expect(await o.login(alex.id)).toMatchObject({
      state: 'none',
      mail: { state: 'failed', problem: 'The mail server refused the user name or password.' },
    });
    // Nothing to wait for: they never got it.
    answer.mockResolvedValueOnce({ status: 'ACCEPTED' } as never);
    await invite(1);
    expect(await o.login(alex.id)).toMatchObject({ state: 'invited', mail: { state: 'sent' } });
    // One more that fails takes nothing away from the link they have.
    await invite(150);
    expect(await o.login(alex.id)).toMatchObject({ state: 'invited', mail: { state: 'failed' } });
  });

  check('look up exactly one email, signs and all', async () => {
    const o = await office();
    const dotted = await o.user('sam.lee', 'TENANT');
    const find = (email: string) => client.user.findMany({ where: { email: emailIs(email) } });
    expect(await find(o.at('sam.lee').toUpperCase())).toEqual([dotted]);
    for (const near of ['sam_lee', 'sam%', 'sam\\.lee', '%'])
      expect(await find(o.at(near)), near).toEqual([]);
    // So one with an underscore is free, though a pattern would find the other.
    const tenant = await o.tenant('sam_lee');
    await o.invite(tenant.id);
    expect(await o.login(tenant.id)).toMatchObject({ state: 'invited', email: o.at('sam_lee') });
    expect(await find(o.at('sam_lee'))).toHaveLength(1);
  });

  check('follow a changed email until they are used, and end the links sent before', async () => {
    const o = await office();
    const alex = await o.tenant('alex');
    await o.invite(alex.id);
    const [old, before] = [await o.link(o.at('alex')), await o.login(alex.id)];
    await o.save(alex.id, 'Alexandra', o.at('alexandra'));
    expect(await o.login(alex.id)).toMatchObject({ state: 'none', email: o.at('alexandra') });
    expect(await readInvite(old, { client })).toBeNull();
    // Nothing to wait for: this address was never sent anything.
    await o.invite(alex.id);
    const identity = await acceptInvite(await o.link(o.at('alexandra')), 'long enough secret', {
      client,
    });
    // The name on file, not the one from when the login was opened.
    expect(identity).toMatchObject({ email: o.at('alexandra'), name: 'Alexandra' });
    expect(before).toMatchObject({ email: o.at('alex') });

    const ben = await o.tenant('ben');
    await o.invite(ben.id);
    const link = await o.link(o.at('ben'));
    for (const email of [null, o.at('jordan')]) {
      // With no email, or somebody else’s, the change is saved and the old link still ends.
      await o.save(ben.id, 'ben', email);
      expect(await readInvite(link, { client })).toBeNull();
      expect((await o.login(ben.id))?.state).toBe('none');
      await expect(o.invite(ben.id)).rejects.toThrow(AccountError);
    }
  });

  check('stay as they are once in use, until somebody asks to move them', async () => {
    const o = await office();
    const account = await o.user('alex', 'TENANT', await hashPassword('the first long secret'));
    const alex = await o.tenant('alex', o.at('alex'), account.id);
    const session = {
      subjectId: account.id,
      organizationId: o.organizationId,
      authVersion: account.updatedAt.getTime(),
      email: account.email,
      name: account.name,
      role: 'TENANT' as const,
      tenantId: alex.id,
      issuedAt: 1,
      expiresAt: 2,
    };
    const now = async () =>
      hydrateCurrentSession(
        session,
        await client.user.findUniqueOrThrow({
          where: { id: account.id },
          include: { tenant: { select: { id: true } } },
        }),
      );
    await o.save(alex.id, 'alex', o.at('new'));
    expect(await o.login(alex.id)).toMatchObject({
      state: 'active',
      email: o.at('alex'),
      contact: o.at('new'),
    });
    expect(await now()).not.toBeNull();
    await expect(o.invite(alex.id)).rejects.toThrow('They already have a login.');
    expect(await now()).not.toBeNull();

    await o.invite(alex.id, { move: true });
    // The same account, so what they signed stays theirs; the old way in is closed.
    expect(await client.user.findUniqueOrThrow({ where: { id: account.id } })).toMatchObject({
      email: o.at('new'),
      passwordHash: null,
    });
    expect(await now()).toBeNull();
    expect(
      await acceptInvite(await o.link(o.at('new')), 'long enough secret', { client }),
    ).toMatchObject({ subjectId: account.id, email: o.at('new') });
  });

  check('never take over somebody else’s email', async () => {
    const o = await office();
    const elsewhere = await office();
    await elsewhere.user('zoe', 'TENANT');
    const owner = await o.user('olive', 'OWNER');
    const taken = await Promise.all([
      o.tenant('one', o.at('jordan')),
      o.tenant('two', ` ${owner.email.toUpperCase()} `),
      o.tenant('three', elsewhere.at('zoe')),
    ]);
    const free = await o.tenant('four');
    // An account whose tenant is gone, with the same email, can be theirs.
    const left = await o.user('five', 'TENANT', 'scrypt$hash');
    const back = await o.tenant('five');
    expect(await tenantsWithTakenEmail(o.organizationId, client)).toEqual(
      new Set(taken.map(({ id }) => id)),
    );
    for (const { id } of taken) {
      await expect(o.invite(id)).rejects.toThrow('Someone else signs in with this email.');
      expect(await o.login(id)).toMatchObject({ state: 'none', taken: true });
    }
    await o.invite(free.id);
    await o.invite(back.id);
    expect(await client.tenant.findUniqueOrThrow({ where: { id: back.id } })).toMatchObject({
      userId: left.id,
    });
    // Whoever had it before does not get in with what they knew.
    expect(await client.user.findUniqueOrThrow({ where: { id: left.id } })).toMatchObject({
      passwordHash: null,
    });
    expect(await o.login(free.id)).toMatchObject({ taken: false, state: 'invited' });
    // Another organization’s tenant is not there to be invited.
    await expect(elsewhere.invite(free.id)).rejects.toThrow('Tenant not found.');
  });

  check('let tenants and owners in by an emailed link, and never a manager', async () => {
    const o = await office();
    const open = async (name: string, role: UserRole) =>
      readInvite(inviteUrl(await o.user(name, role), '').split('/welcome/')[1]!, { client });
    expect(await open('olive', 'OWNER')).toMatchObject({ used: false });
    expect(await open('morgan', 'MANAGER')).toBeNull();
    expect(await open('ada', 'ADMIN')).toBeNull();
    // A tenant’s account with no tenant leads nowhere.
    expect(await open('lost', 'TENANT')).toBeNull();
    expect(await readInvite('made-up', { client })).toBeNull();
  });

  check('run out after a week, and are easy to replace', async () => {
    const o = await office();
    const alex = await o.tenant('alex');
    const start = Date.now();
    await o.invite(alex.id, { now: start });
    const token = await o.link(o.at('alex'));
    const later = start + 7 * 24 * HOUR;
    expect(await o.login(alex.id, later - HOUR)).toMatchObject({ expired: false });
    expect(await o.login(alex.id, later + HOUR)).toMatchObject({ state: 'invited', expired: true });
    expect(await readInvite(token, { client, now: later })).toBeNull();
    expect(await acceptInvite(token, 'long enough secret', { client, now: later })).toBeNull();
    await expect(o.invite(alex.id, { now: start + 30_000 })).rejects.toThrow('Just sent.');
    await o.invite(alex.id, { now: start + 90_000 });
    // Both links lead to the same account until one of them is used.
    expect(await readInvite(token, { client })).toMatchObject({ used: false });

    // “Get a new link” works for them too: they choose their first password that way.
    await sendPasswordRecovery(o.at('alex'), channel.origin, {
      store: createRecoveryStore(client),
      deliver: async (mail) => {
        expect(mail.kind).toBe('PASSWORD_RESET');
        expect(
          await readInvite(mail.content.action!.url.split('/').at(-1)!, { client }),
        ).toBeNull();
      },
    });
    expect.hasAssertions();
  });

  check('lead home when there is nothing to sign, whatever the link says', async () => {
    const o = await office();
    const person = { organizationId: o.organizationId, subjectId: 'nobody', role: 'TENANT' };
    expect(await landingPage(person, '', client)).toBe('/home');
    expect(await landingPage(person, 'lease-1', client)).toBe('/sign/leases/lease-1');
    for (const lease of ['//evil.example', '../dashboard', 'a?b', 'x'.repeat(101)])
      expect(await landingPage(person, lease, client)).toBe('/home');
  });

  it('take two at once for one', async () => {
    client = database;
    const o = await office();
    try {
      const alex = await o.tenant('alex');
      const now = Date.now();
      const sent = await Promise.allSettled([1, 2, 3].map(() => o.invite(alex.id, { now })));
      expect(sent.some(({ status }) => status === 'fulfilled')).toBe(true);
      expect(await client.user.count({ where: { email: o.at('alex') } })).toBe(1);
      expect(await client.emailDelivery.count({ where: { recipient: o.at('alex') } })).toBe(1);

      const token = await o.link(o.at('alex'));
      const passwords = ['the first long secret', 'the second long secret'];
      const accepted = await Promise.all(
        passwords.map((password) => acceptInvite(token, password, { client })),
      );
      expect(accepted.filter(Boolean)).toHaveLength(1);
      const { passwordHash } = await client.user.findFirstOrThrow({
        where: { email: o.at('alex') },
      });
      const { verifyPasswordHash } = await import('@/lib/auth/password');
      expect(await verifyPasswordHash(passwords[accepted.findIndex(Boolean)]!, passwordHash!)).toBe(
        true,
      );
    } finally {
      await database.organization.delete({ where: { id: o.organizationId } });
    }
  }, 20_000);
});
