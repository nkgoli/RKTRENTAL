import { randomUUID } from 'node:crypto';
import type { UserRole } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { acceptInvite, inviteTenant, readInvite, tenantLogin } from '@/lib/auth/accounts';
import { accountsFor, describeAccounts } from '@/lib/auth/choose';
import { authenticateCredentials, CredentialAttemptLimiter } from '@/lib/auth/credentials';
import { WrongPasswordError } from '@/lib/auth/first-password';
import { accountsOf, usersWith } from '@/lib/auth/logins';
import { hashPassword } from '@/lib/auth/password';
import {
  createRecoveryStore,
  recoveryUser,
  resetPassword,
  sendPasswordRecovery,
} from '@/lib/auth/recovery';
import { hydrateCurrentSession } from '@/lib/auth/server-session';
import type { SessionIdentity } from '@/lib/auth/session';
import { connect } from '@/lib/db/connect';
import type { OpenChannel } from '@/lib/mail/channel';
import { rolledBack } from './rolled-back';

const PASSWORD = 'the one long secret';
const channel: OpenChannel = {
  mode: 'sandbox',
  origin: 'http://localhost:3000',
  transport: { name: 'mock', send: vi.fn() },
};

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('one email, several landlords', () => {
  const database = connect();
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

  const authenticate = (email: string, password: string) =>
    authenticateCredentials(email, password, {
      remoteAddress: 'test',
      limiter: new CredentialAttemptLimiter(),
      findUsers: (one) => usersWith(one, client),
    });
  const accept = (token: string, password: string) =>
    acceptInvite(token, password, { client, authenticate });

  async function landlord(name: string) {
    const { id: organizationId } = await client.organization.create({ data: { name } });
    const user = (email: string, role: UserRole, passwordHash: string | null = null) =>
      client.user.create({ data: { organizationId, role, name: 'Erin', email, passwordHash } });
    const manager = await user(`${randomUUID()}@example.test`, 'MANAGER');
    const property = await client.property.create({
      data: {
        organizationId,
        name: `${name} Court`,
        type: 'MULTI_UNIT',
        street: '1 Main St',
        city: 'Austin',
        state: 'TX',
        postalCode: '78701',
      },
    });
    const tenant = async (email: string) => {
      const { id } = await client.tenant.create({ data: { organizationId, name: 'Erin', email } });
      const unit = await client.unit.create({
        data: { organizationId, propertyId: property.id, number: '4B' },
      });
      const lease = await client.lease.create({
        data: {
          organizationId,
          unitId: unit.id,
          startDate: new Date('2026-01-01'),
          endDate: new Date('2070-01-01'),
          monthlyRent: '1500',
          deposit: '0',
          status: 'ACTIVE',
        },
      });
      await client.leaseTenant.create({
        data: { organizationId, leaseId: lease.id, tenantId: id, isPrimary: true },
      });
      return { id, lease: lease.id };
    };
    return {
      organizationId,
      user,
      tenant,
      login: (id: string) => tenantLogin(organizationId, id, { client }),
      /** The link in the email an invite sends. */
      invite: async (tenantId: string) => {
        const sender = { organizationId, subjectId: manager.id, name: 'M', email: manager.email };
        const { body } = await inviteTenant(sender, tenantId, channel, { client });
        return /\/welcome\/([\w.-]+)/.exec(body)![1]!;
      },
    };
  }
  const roles = (accounts: SessionIdentity[]) => accounts.map(({ role }) => role);

  check('invite the same person, who chooses one password', async () => {
    const email = `erin-${randomUUID()}@example.test`;
    const [maple, harbor] = [await landlord('Maple'), await landlord('Harbor')];
    const [first, second] = [await maple.tenant(email), await harbor.tenant(email.toUpperCase())];
    const [one, two] = [await maple.invite(first.id), await harbor.invite(second.id)];
    expect(await readInvite(one, { client })).toMatchObject({ used: false, known: false });

    const chosen = await accept(one, PASSWORD);
    expect(chosen).toMatchObject({ organizationId: maple.organizationId, tenantId: first.id });
    expect(chosen).not.toHaveProperty('several');
    // Neither landlord hears of the other, nor does one login make them the other's.
    expect(await harbor.login(second.id)).toMatchObject({ state: 'invited', taken: false });
    expect(await authenticate(email, PASSWORD)).toMatchObject([{ subjectId: chosen!.subjectId }]);

    expect(await readInvite(two, { client })).toMatchObject({ used: false, known: true });
    await expect(accept(two, 'another long secret')).rejects.toThrow(WrongPasswordError);
    expect(await harbor.login(second.id)).toMatchObject({ state: 'invited' });
    const joined = await accept(two, PASSWORD);
    expect(joined).toMatchObject({ organizationId: harbor.organizationId, several: true });
    expect(await harbor.login(second.id)).toMatchObject({ state: 'active' });

    const accounts = await authenticate(email, PASSWORD);
    expect(accounts).toMatchObject([
      { subjectId: chosen!.subjectId, several: true },
      { subjectId: joined!.subjectId, several: true },
    ]);
    expect(await accountsOf(joined!, client)).toEqual(accounts);
    expect(await describeAccounts(accounts, client)).toEqual([
      { id: chosen!.subjectId, role: 'TENANT', title: 'Maple Court 4B' },
      { id: joined!.subjectId, role: 'TENANT', title: 'Harbor Court 4B' },
    ]);
  });

  check('open the account that a page is for', async () => {
    const email = `erin-${randomUUID()}@example.test`;
    const hash = await hashPassword(PASSWORD);
    const [own, maple, harbor] = [
      await landlord('Own'),
      await landlord('Maple'),
      await landlord('Harbor'),
    ];
    const rented = await maple.tenant(email);
    const link = await maple.invite(rented.id);
    const [manager] = [
      await own.user(email, 'MANAGER', hash),
      await harbor.user(email, 'OWNER', hash),
    ];
    await accept(link, PASSWORD);
    const accounts = await authenticate(email, PASSWORD);
    // A landlord's own homes come first, however late they were added.
    expect(roles(accounts)).toEqual(['MANAGER', 'OWNER', 'TENANT']);
    const meant = async (page: string) => roles(await accountsFor(accounts, page, client));
    expect(await meant('/pay?month=2026-12')).toEqual(['TENANT']);
    expect(await meant('/properties/1')).toEqual(['MANAGER']);
    expect(await meant(`/sign/leases/${rented.lease}`)).toEqual(['TENANT']);
    expect(await meant(`/api/leases/${rented.lease}/signing`)).toEqual(['TENANT']);
    for (const page of ['', '/', '/sign', '/sign/leases/nobodys', '//evil.example'])
      expect(await meant(page), page).toEqual([]);
    expect((await describeAccounts(accounts, client)).map(({ title }) => title)).toEqual([
      'Own',
      'Harbor',
      'Maple Court 4B',
    ]);

    // An account with another password is not theirs to go on to, whatever its email.
    await client.user.update({
      where: { id: manager.id },
      data: { passwordHash: await hashPassword('somebody else’s secret') },
    });
    expect(roles(await authenticate(email, PASSWORD))).toEqual(['OWNER', 'TENANT']);
    expect(roles(await accountsOf(accounts[2]!, client))).toEqual(['OWNER', 'TENANT']);
    expect(await accountsOf({ subjectId: 'nobody', email }, client)).toEqual([]);
  });

  check('change the password of all with one link, and sign them out of each', async () => {
    const email = `erin-${randomUUID()}@example.test`;
    const hash = await hashPassword(PASSWORD);
    const [own, maple, harbor] = [
      await landlord('Own'),
      await landlord('Maple'),
      await landlord('Harbor'),
    ];
    await own.user(email, 'MANAGER', hash);
    await maple.user(email.toUpperCase(), 'OWNER', hash);
    const waiting = await harbor.tenant(email);
    const invite = await harbor.invite(waiting.id);
    const before = await authenticate(email, PASSWORD);
    expect(roles(before)).toEqual(['MANAGER', 'OWNER']);

    const store = createRecoveryStore(client);
    const links: string[] = [];
    await sendPasswordRecovery(` ${email.toUpperCase()}`, channel.origin, {
      store,
      deliver: async ({ content }) => links.push(content.action!.url.split('/recover/')[1]!),
    });
    expect(links).toHaveLength(1);
    expect(await recoveryUser(links[0]!, { store })).toMatchObject({ email });
    expect(await resetPassword(links[0]!, 'a brand new secret', { store })).toBe(true);
    expect(await resetPassword(links[0]!, 'and one more secret', { store })).toBe(false);

    expect(await authenticate(email, PASSWORD)).toEqual([]);
    const after = await authenticate(email, 'a brand new secret');
    expect(roles(after)).toEqual(['MANAGER', 'OWNER']);
    for (const session of before) {
      const row = await client.user.findUniqueOrThrow({
        where: { id: session.subjectId },
        include: { tenant: { select: { id: true } } },
      });
      expect(hydrateCurrentSession({ ...session, issuedAt: 1, expiresAt: 2 }, row)).toBeNull();
    }
    // An invite nobody has used yet stays one, and asks for the new password.
    expect(await harbor.login(waiting.id)).toMatchObject({ state: 'invited', expired: false });
    await expect(accept(invite, PASSWORD)).rejects.toThrow(WrongPasswordError);
    expect(await accept(invite, 'a brand new secret')).toMatchObject({ role: 'TENANT' });
  });

  it('let nobody choose two passwords at once', async () => {
    client = database;
    const email = `erin-${randomUUID()}@example.test`;
    const [maple, harbor] = [await landlord('Maple'), await landlord('Harbor')];
    try {
      const links = [
        await maple.invite((await maple.tenant(email)).id),
        await harbor.invite((await harbor.tenant(email)).id),
      ];
      const passwords = ['the first long secret', 'the second long secret'];
      const opened = await Promise.all(links.map((link, index) => accept(link, passwords[index]!)));
      expect(opened.filter(Boolean)).toHaveLength(1);
      const winner = opened.findIndex(Boolean);
      expect(await authenticate(email, passwords[winner]!)).toHaveLength(1);
      expect(await authenticate(email, passwords[1 - winner]!)).toEqual([]);
      // The other link still works, with the password that was chosen.
      expect(await accept(links[1 - winner]!, passwords[winner]!)).toMatchObject({ several: true });
    } finally {
      await database.organization.deleteMany({
        where: { id: { in: [maple.organizationId, harbor.organizationId] } },
      });
    }
  }, 20_000);
});
