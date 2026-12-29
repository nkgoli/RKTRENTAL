import { randomUUID } from 'node:crypto';
import type { Prisma, User, UserRole } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  acceptInvite,
  AccountError,
  EmailTakenError,
  landingPage,
  readInvite,
} from '@/lib/auth/accounts';
import type { Access, Area } from '@/lib/auth/areas';
import { leadsSomewhere, usersWith } from '@/lib/auth/logins';
import { hydrateCurrentSession } from '@/lib/auth/server-session';
import { connect } from '@/lib/db/connect';
import type { OpenChannel } from '@/lib/mail/channel';
import { teamToTell } from '@/lib/mail/team';
import { listOwnerRows } from '@/lib/owners/service';
import {
  inviteMember,
  listTeam,
  OwnsHomesError,
  removeMember,
  saveMember,
} from '@/lib/team/service';
import type { MemberInput } from '@/lib/team/validation';
import { turnOffLogin } from '@/lib/tenants/login';
import { rolledBack } from './rolled-back';

const channel: OpenChannel = {
  mode: 'sandbox',
  origin: 'http://localhost:3000',
  transport: { name: 'mock', send: vi.fn() },
};

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('the team in PostgreSQL', () => {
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

  /** A company that Jordan began and runs. Everybody else came later, one day after the other. */
  async function office() {
    const suffix = randomUUID().slice(0, 8);
    const organizationId = `team-${suffix}`;
    await client.organization.create({ data: { id: organizationId, name: 'Harbor Homes' } });
    const at = (name: string) => `${name.toLowerCase()}-${suffix}@example.test`;
    let day = 0;
    const user = (
      name: string,
      role: UserRole,
      over: Partial<Prisma.UserUncheckedCreateInput> = {},
    ) =>
      client.user.create({
        data: {
          organizationId,
          role,
          name,
          email: at(name),
          passwordHash: 'scrypt$hash',
          createdAt: new Date(Date.UTC(2026, 0, ++day)),
          ...over,
        },
      });
    const property = (name: string, ownerId: string) =>
      client.property.create({
        data: {
          organizationId,
          ownerId,
          name,
          type: 'MULTI_UNIT',
          street: '1 Harbor Way',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
        },
      });
    const jordan = await user('Jordan', 'MANAGER');
    const as = ({ id, name, email }: User) => ({ organizationId, subjectId: id, name, email });
    const save = (
      id: string | null,
      name: string,
      access: Access,
      over: Partial<MemberInput> = {},
    ) =>
      saveMember(as(jordan), id, { name, email: at(name), phone: null, access, ...over }, client);
    const rows = () => listTeam(as(jordan), { client });
    return {
      organizationId,
      at,
      as,
      user,
      /** Somebody who rents a home and has a login. */
      tenant: async (name: string) => {
        const { id: userId, email } = await user(name, 'TENANT');
        const data = { organizationId, name, email, userId };
        return { ...(await client.tenant.create({ data })), userId };
      },
      property,
      jordan,
      save,
      rows,
      row: async (id: string) => (await rows()).find((one) => one.id === id),
      stored: (id: string) => client.user.findUniqueOrThrow({ where: { id } }),
      invite: (id: string) => inviteMember(as(jordan), id, channel, { client }),
      remove: (id: string) => removeMember(as(jordan), id, client),
      /** The link in the last invite to somebody. */
      link: async (name: string) => {
        const { body } = await client.emailDelivery.findFirstOrThrow({
          where: { organizationId, recipient: at(name), kind: 'ACCOUNT_INVITE' },
          orderBy: { sentAt: 'desc' },
        });
        return /\/welcome\/([\w.-]+)/.exec(body)![1]!;
      },
      /** What the app makes of a sign-in from before, with their account as it is now. */
      still: async (identity: NonNullable<Awaited<ReturnType<typeof acceptInvite>>>) =>
        hydrateCurrentSession(
          { ...identity, issuedAt: 1, expiresAt: 2 },
          await client.user.findUnique({
            where: { id: identity.subjectId },
            include: { tenant: { select: { id: true } } },
          }),
        ),
    };
  }

  check('takes somebody from a name and an email to signed in, with their part only', async () => {
    const o = await office();
    const robin = await o.save(null, 'Robin', ['REPAIRS', 'LEASING'], { phone: '(512) 555-0100' });
    expect(robin).toEqual({ id: expect.any(String), name: 'Robin', waits: true });
    expect(await o.row(robin.id)).toEqual({
      id: robin.id,
      name: 'Robin',
      email: o.at('Robin'),
      phone: '(512) 555-0100',
      access: ['REPAIRS', 'LEASING'],
      login: { state: 'none', mail: null, expired: false },
      you: false,
      fixed: false,
      owns: [],
    });

    const mail = await o.invite(robin.id);
    expect(mail).toMatchObject({ kind: 'ACCOUNT_INVITE', recipient: o.at('Robin') });
    expect(mail.body).toContain('Repairs, Leasing');
    expect((await o.row(robin.id))!.login).toMatchObject({ state: 'invited', expired: false });

    const identity = await acceptInvite(await o.link('Robin'), 'long enough secret', { client });
    expect(identity).toMatchObject({ role: 'HELPER', areas: ['REPAIRS', 'LEASING'] });
    expect(await landingPage(identity!, '', client)).toBe('/dashboard');
    expect((await o.row(robin.id))!.login).toMatchObject({ state: 'active', mail: null });
    expect(await o.still(identity!)).toMatchObject({
      role: 'HELPER',
      areas: ['REPAIRS', 'LEASING'],
    });
  });

  check('can have others who run the company, and lists whoever began it first', async () => {
    const o = await office();
    const kim = await o.save(null, 'Kim', 'ALL');
    const robin = await o.save(null, 'Robin', ['MONEY']);
    await o.user('Olive', 'OWNER');
    await o.user('Tess', 'TENANT');
    // Somebody who was taken off, long ago.
    await o.user('Gus', 'HELPER', { passwordHash: null });
    expect(
      (await o.rows()).map(({ name, access, you, fixed }) => [name, access, you, fixed]),
    ).toEqual([
      ['Jordan', 'ALL', true, true],
      ['Kim', 'ALL', false, false],
      ['Robin', ['MONEY'], false, false],
    ]);
    expect(await o.stored(kim.id)).toMatchObject({ role: 'MANAGER', areas: [] });
    // What Kim sees: they can change Robin, but neither themselves nor Jordan.
    const seen = await listTeam(o.as(await o.stored(kim.id)), { client });
    expect(seen.map(({ name, you, fixed }) => [name, you, fixed])).toEqual([
      ['Jordan', false, true],
      ['Kim', true, true],
      ['Robin', false, false],
    ]);
    expect(seen[2].id).toBe(robin.id);
    expect(await listTeam((await office()).as(o.jordan), { client })).toHaveLength(1);
  });

  check(
    'gives somebody something else to do from their next click on, still signed in',
    async () => {
      const o = await office();
      const { id } = await o.save(null, 'Robin', ['REPAIRS']);
      await o.invite(id);
      const early = await o.link('Robin');
      expect(await o.save(id, 'Robin Lee', ['REPAIRS', 'MONEY'], { email: o.at('ROBIN') })).toEqual(
        {
          id,
          name: 'Robin Lee',
          waits: false,
        },
      );
      // The link they have keeps working.
      const identity = await acceptInvite(early, 'long enough secret', { client });
      expect(identity).toMatchObject({ name: 'Robin Lee', areas: ['REPAIRS', 'MONEY'] });

      const before = await o.stored(id);
      const change = (access: Access) =>
        o.save(id, 'Robin Lee', access, { email: o.at('Robin'), phone: '512 555 0100' });
      await change(['LEASING']);
      expect(await o.still(identity!)).toMatchObject({ role: 'HELPER', areas: ['LEASING'] });
      await change('ALL');
      expect(await o.still(identity!)).toMatchObject({ role: 'MANAGER', areas: undefined });
      await change(['MONEY']);
      expect(await o.still(identity!)).toMatchObject({ role: 'HELPER', areas: ['MONEY'] });
      expect(await o.stored(id)).toEqual({ ...before, phone: '512 555 0100', areas: ['MONEY'] });
    },
  );

  check('starts over with a new email, which ends the old login and its links', async () => {
    const o = await office();
    const { id } = await o.save(null, 'Robin', ['MONEY']);
    await o.invite(id);
    const old = await o.link('Robin');
    const identity = await acceptInvite(old, 'long enough secret', { client });
    expect(await o.save(id, 'Robin', ['MONEY'], { email: o.at('New') })).toMatchObject({
      waits: true,
    });
    expect(await o.still(identity!)).toBeNull();
    expect(await readInvite(old, { client })).toBeNull();
    expect(await o.row(id)).toMatchObject({ email: o.at('New'), login: { state: 'none' } });
    await o.invite(id);
    expect(await readInvite(await o.link('New'), { client })).toMatchObject({ used: false });
  });

  check('is changed by nobody about themselves, nor about whoever began it', async () => {
    const o = await office();
    const kim = await o.user('Kim', 'MANAGER');
    const tess = await o.user('Tess', 'TENANT');
    const olive = await o.user('Olive', 'OWNER');
    const elsewhere = await office();
    const zoe = await elsewhere.save(null, 'Zoe', ['MONEY']);
    const input = { name: 'X', email: o.at('X'), phone: null, access: ['REPAIRS'] as Area[] };
    const tries: [User, string, string][] = [
      [o.jordan, o.jordan.id, 'You can’t change your own access.'],
      [kim, kim.id, 'You can’t change your own access.'],
      [kim, o.jordan.id, 'Jordan’s access can’t be changed.'],
      [o.jordan, tess.id, 'They aren’t on your team any more.'],
      [o.jordan, olive.id, 'They aren’t on your team any more.'],
      [o.jordan, zoe.id, 'They aren’t on your team any more.'],
      [o.jordan, 'nobody', 'They aren’t on your team any more.'],
    ];
    const everybody = () => client.user.findMany({ orderBy: { id: 'asc' }, where: ours });
    const ours = { organizationId: { in: [o.organizationId, elsewhere.organizationId] } };
    const before = await everybody();
    for (const [who, id, why] of tries) {
      await expect(saveMember(o.as(who), id, input, client), why).rejects.toThrow(why);
      await expect(removeMember(o.as(who), id, client), why).rejects.toThrow(why);
    }
    for (const id of [tess.id, olive.id, zoe.id, 'nobody'])
      await expect(o.invite(id)).rejects.toThrow('They aren’t on your team any more.');
    expect(await everybody()).toEqual(before);
    // Somebody else who runs the company can be changed, but not by a helper's hand: see the guard.
    await saveMember(o.as(o.jordan), kim.id, { ...input, name: 'Kim' }, client);
    expect(await o.stored(kim.id)).toMatchObject({ role: 'HELPER', areas: ['REPAIRS'] });
  });

  check('never shares an email with a tenant or somebody else on it', async () => {
    const o = await office();
    await o.tenant('Tess');
    const robin = await o.save(null, 'Robin', ['MONEY']);
    for (const id of [null, robin.id])
      for (const name of ['Tess', 'Jordan']) {
        const attempt = o.save(id, 'Sam', ['REPAIRS'], { email: o.at(name).toUpperCase() });
        await expect(attempt).rejects.toThrow(EmailTakenError);
        await expect(attempt).rejects.toThrow(`${name} already uses this email.`);
      }
    // Nothing of what was typed stays.
    expect(await o.row(robin.id)).toMatchObject({ name: 'Robin', access: ['MONEY'] });
    // With another landlord, the same person is somebody else.
    const elsewhere = await office();
    await elsewhere.save(null, 'Robin', ['REPAIRS'], { email: o.at('Robin') });
    const accounts = await usersWith(o.at('Robin'), client);
    expect(accounts.map(({ areas }) => areas)).toEqual([['MONEY'], ['REPAIRS']]);
  });

  check('takes over the email of a tenant whose login was turned off', async () => {
    const o = await office();
    const tess = await o.tenant('Tess');
    await turnOffLogin({ organizationId: o.organizationId, name: 'Jordan' }, tess.id, { client });
    // Some that no tenant has any more kept their password.
    await client.user.update({
      where: { id: tess.userId },
      data: { passwordHash: 'scrypt$hash' },
    });
    const { id } = await o.save(null, 'Tess', ['MONEY']);
    expect(id).not.toBe(tess.userId);
    // What was signed with it keeps its account, which opens nothing.
    expect(await o.stored(tess.userId)).toMatchObject({
      ...{ role: 'TENANT', name: 'Tess', passwordHash: null },
      email: `${tess.userId}@removed.invalid`,
    });
    const accounts = await usersWith(o.at('Tess'), client);
    expect(accounts.map(({ role }) => role)).toEqual(['HELPER']);
  });

  check('takes an owner in with the login they have, once they get everything', async () => {
    const o = await office();
    const olive = await o.user('Olive', 'OWNER', { phone: '(512) 555-0123' });
    await o.property('Maple Court', olive.id);
    await o.property('Ash House', olive.id);
    const signedIn = {
      ...{ subjectId: olive.id, organizationId: o.organizationId, role: 'OWNER' as const },
      ...{ authVersion: olive.updatedAt.getTime(), email: olive.email, name: olive.name },
    };
    expect(await o.still(signedIn)).toMatchObject({ role: 'OWNER' });
    const attempt = o.save(null, 'Olive', ['MONEY']);
    await expect(attempt).rejects.toThrow(OwnsHomesError);
    await expect(attempt).rejects.toThrow(
      'Olive owns Ash House and Maple Court, so they need everything.',
    );
    expect(await o.save(null, 'Olive Tran', 'ALL', { email: o.at('Olive') })).toEqual({
      id: olive.id,
      name: 'Olive Tran',
      waits: false,
    });
    expect(await o.stored(olive.id)).toMatchObject({
      role: 'MANAGER',
      phone: '(512) 555-0123',
      passwordHash: 'scrypt$hash',
    });
    // The browser still has them down as an owner, and each page would lead back to the other.
    expect(await o.still(signedIn)).toBeNull();
    expect((await o.row(olive.id))!.owns).toEqual(['Ash House', 'Maple Court']);
    // As long as something is theirs they can't be given less, and it stays theirs.
    await expect(o.save(olive.id, 'Olive', ['MONEY'])).rejects.toThrow(OwnsHomesError);
    await o.remove(olive.id);
    expect(await o.stored(olive.id)).toMatchObject({
      role: 'OWNER',
      email: o.at('Olive'),
      passwordHash: 'scrypt$hash',
    });
    expect(await o.row(olive.id)).toBeUndefined();
    const owners = await listOwnerRows(o.organizationId, { client });
    expect(owners.map(({ name, properties }) => [name, properties.length])).toEqual([
      ['Olive Tran', 2],
    ]);
    // An owner nothing belongs to any more can help with a part.
    const amir = await o.user('Amir', 'OWNER', { passwordHash: null });
    expect(await o.save(null, 'Amir', ['REPAIRS'])).toEqual({
      id: amir.id,
      name: 'Amir',
      waits: true,
    });
    // Without a password they weren't signed in, and the link to a lease they sign still works.
    expect(await o.stored(amir.id)).toMatchObject({ role: 'HELPER', updatedAt: amir.updatedAt });
  });

  check('keeps nothing but the name of somebody who was taken off', async () => {
    const o = await office();
    const robin = await o.save(null, 'Robin', ['REPAIRS'], { phone: '(512) 555-0100' });
    await o.invite(robin.id);
    const token = await o.link('Robin');
    const identity = await acceptInvite(token, 'long enough secret', { client });
    await o.remove(robin.id);

    expect(await o.still(identity!)).toBeNull();
    expect(await readInvite(token, { client })).toBeNull();
    expect((await o.rows()).map(({ name }) => name)).toEqual(['Jordan']);
    expect(await o.stored(robin.id)).toMatchObject({
      name: 'Robin',
      role: 'HELPER',
      areas: [],
      email: `${robin.id}@removed.invalid`,
      phone: null,
      passwordHash: null,
    });
    await expect(o.remove(robin.id)).rejects.toThrow(AccountError);
    // They can come back, as somebody new.
    const again = await o.save(null, 'Robin', ['MONEY']);
    expect(again).toMatchObject({ waits: true });
    expect(again.id).not.toBe(robin.id);
    // Whoever ran the company with Jordan goes the same way.
    const kim = await o.user('Kim', 'MANAGER');
    await o.remove(kim.id);
    expect(await o.stored(kim.id)).toMatchObject({ role: 'HELPER', areas: [], name: 'Kim' });
  });

  check('is let in only while something is their work', async () => {
    const o = await office();
    const robin = await o.user('Robin', 'HELPER', { areas: ['REPAIRS'] });
    const signedIn = {
      ...{ subjectId: robin.id, organizationId: o.organizationId, role: 'HELPER' as const },
      ...{ authVersion: robin.updatedAt.getTime(), email: robin.email, name: robin.name },
    };
    const accounts = async () => (await usersWith(robin.email, client)).filter(leadsSomewhere);
    expect(await o.still(signedIn)).toMatchObject({ areas: ['REPAIRS'] });
    expect(await accounts()).toHaveLength(1);
    // Nothing else of them changes: neither their password nor what their browser knows.
    await client.$executeRaw`UPDATE "User" SET areas = '{}' WHERE id = ${robin.id}`;
    expect(await o.still(signedIn)).toBeNull();
    expect(await accounts()).toEqual([]);
  });

  check('hears the news about its own work, whoever began it first', async () => {
    const o = await office();
    const robin = await o.user('Robin', 'HELPER', { areas: ['LEASING'] });
    const sam = await o.user('Sam', 'HELPER', { areas: ['MONEY'] });
    await o.user('Waits', 'HELPER', { areas: ['LEASING'], passwordHash: null });
    await o.user('Quiet', 'HELPER', { areas: ['LEASING'], emailNotificationsEnabled: false });
    await o.user('Gone', 'HELPER');
    await o.user('Olive', 'OWNER');
    await o.user('Tess', 'TENANT');
    const told = (areas: Area[], first: string | null) =>
      teamToTell(o.organizationId, areas, first, client);
    expect(await told(['LEASING'], null)).toEqual([o.at('Jordan'), o.at('Robin')]);
    expect(await told(['MONEY'], null)).toEqual([o.at('Jordan'), o.at('Sam')]);
    expect(await told(['LEASING', 'REPAIRS'], null)).toEqual([o.at('Jordan'), o.at('Robin')]);
    // Whoever it is about hears it alone, for as long as it is their work.
    expect(await told(['LEASING'], robin.id)).toEqual([o.at('Robin')]);
    expect(await told(['LEASING'], sam.id)).toEqual([o.at('Jordan'), o.at('Robin')]);
    // Who wants no emails gets none, and nobody else hears it for them.
    await client.user.update({
      where: { id: robin.id },
      data: { emailNotificationsEnabled: false },
    });
    expect(await told(['LEASING'], robin.id)).toEqual([]);
  });

  check('has areas only where somebody is a helper', async () => {
    const o = await office();
    await expect(
      client.$transaction((tx) =>
        tx.user.create({
          data: {
            organizationId: o.organizationId,
            role: 'TENANT',
            areas: ['MONEY'],
            name: 'Tess',
            email: o.at('Tess'),
          },
        }),
      ),
    ).rejects.toThrow('User_areas_of_helpers');
  });
});
