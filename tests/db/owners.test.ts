import { randomUUID } from 'node:crypto';
import type { UserRole } from '@prisma/client';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { acceptInvite, EmailTakenError, landingPage, readInvite } from '@/lib/auth/accounts';
import { hashPassword } from '@/lib/auth/password';
import { hydrateCurrentSession } from '@/lib/auth/server-session';
import { connect } from '@/lib/db/connect';
import type { OpenChannel } from '@/lib/mail/channel';
import {
  inviteOwner,
  listOwnerRows,
  removeOwner,
  saveOwner,
  turnOffOwnerLogin,
} from '@/lib/owners/service';
import { propertiesDb } from '@/lib/properties/data';
import { turnOffLogin } from '@/lib/tenants/login';
import { rolledBack } from './rolled-back';

const HOUR = 3_600_000;
const channel: OpenChannel = {
  mode: 'sandbox',
  origin: 'http://localhost:3000',
  transport: { name: 'mock', send: vi.fn() },
};

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('owners in PostgreSQL', () => {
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

  async function office() {
    const suffix = randomUUID().slice(0, 8);
    const organizationId = `owners-${suffix}`;
    await client.organization.create({ data: { id: organizationId, name: 'Harbor Homes' } });
    const at = (name: string) => `${name}-${suffix}@example.test`;
    const user = (name: string, role: UserRole, passwordHash: string | null = null) =>
      client.user.create({
        data: { organizationId, role, name, email: at(name), passwordHash },
      });
    const property = (name: string, ownerId?: string, archivedAt?: Date) =>
      client.property.create({
        data: {
          organizationId,
          ownerId,
          name,
          archivedAt,
          type: 'MULTI_UNIT',
          street: '1 Harbor Way',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
        },
      });
    const manager = await user('jordan', 'MANAGER', 'scrypt$hash');
    const sender = { organizationId, subjectId: manager.id, name: 'Jordan', email: manager.email };
    return {
      organizationId,
      at,
      user,
      property,
      manager,
      save: (ownerId: string | null, name: string, email: string, phone: string | null = null) =>
        saveOwner(organizationId, ownerId, { name, email, phone }, client),
      remove: (ownerId: string) => removeOwner(organizationId, ownerId, client),
      turnOff: (ownerId: string) => turnOffOwnerLogin(organizationId, ownerId, client),
      invite: (ownerId: string, now?: number) =>
        inviteOwner(sender, ownerId, channel, { client, now }),
      rows: (now?: number) => listOwnerRows(organizationId, { client, now }),
      row: async (ownerId: string, now?: number) =>
        (await listOwnerRows(organizationId, { client, now })).find(({ id }) => id === ownerId)!,
      /** The link in the last invite to somebody. */
      link: async (recipient: string) => {
        const { body } = await client.emailDelivery.findFirstOrThrow({
          where: { organizationId, recipient, kind: 'ACCOUNT_INVITE' },
          orderBy: { sentAt: 'desc' },
        });
        return /\/welcome\/([\w.-]+)/.exec(body)![1]!;
      },
    };
  }

  check('go from a name and an email to signed in', async () => {
    const o = await office();
    const olive = await o.save(null, 'Olive Tran', o.at('olive'), '(512) 555-0100');
    expect(await o.row(olive.id)).toEqual({
      id: olive.id,
      name: 'Olive Tran',
      email: o.at('olive'),
      phone: '(512) 555-0100',
      manager: false,
      properties: [],
      login: { state: 'none', mail: null, expired: false },
      signing: false,
      removable: true,
    });
    // Adding somebody sends them nothing.
    expect(await client.emailDelivery.count({ where: { recipient: o.at('olive') } })).toBe(0);

    await o.property('Maple Court', olive.id);
    const mail = await o.invite(olive.id);
    expect(mail).toMatchObject({ kind: 'ACCOUNT_INVITE', recipient: o.at('olive') });
    expect(mail.html).toContain('Maple Court');
    expect((await o.row(olive.id)).login).toMatchObject({
      state: 'invited',
      mail: { state: 'kept', id: mail.id },
      expired: false,
    });
    await expect(o.invite(olive.id)).rejects.toThrow('Just sent. Try again in a minute.');

    const token = await o.link(o.at('olive'));
    const identity = await acceptInvite(token, 'long enough secret', { client });
    expect(identity).toMatchObject({ role: 'OWNER', email: o.at('olive'), name: 'Olive Tran' });
    expect(await landingPage(identity!, '', client)).toBe('/sign');
    expect((await o.row(olive.id)).login).toMatchObject({ state: 'active', mail: null });
    await expect(o.invite(olive.id)).rejects.toThrow('They already have a login.');
  });

  check('list everyone property belongs to, with what is theirs', async () => {
    const o = await office();
    const olive = await o.save(null, 'Olive', o.at('olive'));
    const amir = await o.save(null, 'Amir', o.at('amir'));
    const maple = await o.property('Maple Court', olive.id);
    await o.property('Ash House', olive.id);
    await o.property('Sold house', olive.id, new Date());
    await o.property('Nobody’s', undefined);
    const unit = (number: string, status: 'VACANT' | 'ARCHIVED') =>
      client.unit.create({
        data: {
          organizationId: o.organizationId,
          propertyId: maple.id,
          number,
          status,
          bedrooms: 1,
          bathrooms: 1,
          listedRent: 1000,
        },
      });
    await unit('1', 'VACANT');
    await unit('2', 'VACANT');
    await unit('3', 'ARCHIVED');
    await o.user('tess', 'TENANT');
    await o.user('morgan', 'MANAGER', 'scrypt$hash');
    // A manager is only listed while something is theirs.
    await o.property('Jordan’s duplex', o.manager.id);

    const rows = await o.rows();
    expect(rows.map(({ name }) => name)).toEqual(['Amir', 'jordan', 'Olive']);
    const [first, manager, second] = rows;
    expect(first).toMatchObject({ id: amir.id, properties: [], removable: true });
    expect(manager).toMatchObject({ manager: true, removable: false, login: { state: 'active' } });
    expect(second!.properties).toEqual([
      expect.objectContaining({ name: 'Ash House', units: 0 }),
      { id: maple.id, name: 'Maple Court', units: 2 },
    ]);
    // The other organization sees none of them.
    expect(await (await office()).rows()).toEqual([]);
  });

  check('keep their login and their links when only a name or number changes', async () => {
    const o = await office();
    const olive = await o.save(null, 'Olive', o.at('olive'));
    await o.invite(olive.id);
    const token = await o.link(o.at('olive'));
    await o.save(olive.id, 'Olive Tran', o.at('olive').toUpperCase(), '512 555 0100');
    expect(await o.row(olive.id)).toMatchObject({
      name: 'Olive Tran',
      email: o.at('olive'),
      phone: '512 555 0100',
      login: { state: 'invited', expired: false },
    });
    expect(await readInvite(token, { client })).toMatchObject({ used: false });

    const identity = await acceptInvite(token, 'long enough secret', { client });
    await o.save(olive.id, 'Olive T. Tran', o.at('olive'));
    const signedIn = hydrateCurrentSession(
      { ...identity!, issuedAt: 1, expiresAt: 2 },
      await client.user.findUniqueOrThrow({
        where: { id: olive.id },
        include: { tenant: { select: { id: true } } },
      }),
    );
    expect(signedIn).toMatchObject({ subjectId: olive.id, name: 'Olive T. Tran' });
    expect(await o.row(olive.id)).toMatchObject({ phone: null, login: { state: 'active' } });
  });

  check('start over with a new email, which ends the old login and its links', async () => {
    const o = await office();
    const owner = await o.user('olive', 'OWNER', await hashPassword('the first long secret'));
    await o.save(owner.id, 'Olive', o.at('new'));
    // The same account, so the leases they signed stay theirs.
    expect(await client.user.findUniqueOrThrow({ where: { id: owner.id } })).toMatchObject({
      email: o.at('new'),
      passwordHash: null,
    });
    expect((await o.row(owner.id)).login).toMatchObject({ state: 'none', mail: null });

    await o.invite(owner.id);
    const token = await o.link(o.at('new'));
    await o.save(owner.id, 'Olive', o.at('newer'));
    expect(await readInvite(token, { client })).toBeNull();
    expect((await o.row(owner.id)).login.state).toBe('none');
    // Nothing to wait for: this address was never sent anything.
    await o.invite(owner.id);
    // Back to an address that was: its old link stays dead, so nothing invites them any more.
    await o.save(owner.id, 'Olive', o.at('new'));
    expect((await o.row(owner.id)).login).toEqual({ state: 'none', mail: null, expired: false });
  });

  check('lose their login by hand, and come back with the next invite', async () => {
    const o = await office();
    const olive = await o.save(null, 'Olive', o.at('olive'), '512 555 0100');
    const maple = await o.property('Maple Court', olive.id);
    await o.invite(olive.id);
    const token = await o.link(o.at('olive'));
    const identity = await acceptInvite(token, 'the first long secret', { client });
    const account = () =>
      client.user.findUniqueOrThrow({
        where: { id: olive.id },
        include: { tenant: { select: { id: true } } },
      });
    const session = { ...identity!, issuedAt: 1, expiresAt: 2 };
    expect(hydrateCurrentSession(session, await account())).toMatchObject({ subjectId: olive.id });

    await o.turnOff(olive.id);
    expect(hydrateCurrentSession(session, await account())).toBeNull();
    expect(await account()).toMatchObject({ passwordHash: null, email: o.at('olive') });
    // Not a word of an invite: the one they had was used long ago.
    expect(await o.row(olive.id)).toEqual({
      ...{ id: olive.id, name: 'Olive', email: o.at('olive'), phone: '512 555 0100' },
      manager: false,
      properties: [{ id: maple.id, name: 'Maple Court', units: 0 }],
      login: { state: 'none', mail: null, expired: false },
      signing: false,
      removable: false,
    });

    const now = Date.now() + HOUR;
    await o.invite(olive.id, now);
    expect((await o.row(olive.id)).login).toMatchObject({ state: 'invited', expired: false });
    const again = await o.link(o.at('olive'));
    const back = await acceptInvite(again, 'the second long secret', { client, now });
    expect(back).toMatchObject({ subjectId: olive.id, role: 'OWNER' });
  });

  check('have an invite withdrawn before they used it', async () => {
    const o = await office();
    const olive = await o.save(null, 'Olive', o.at('olive'));
    await o.invite(olive.id);
    const token = await o.link(o.at('olive'));
    expect(await readInvite(token, { client })).toMatchObject({ used: false });
    await o.turnOff(olive.id);
    expect(await readInvite(token, { client })).toBeNull();
    expect(await acceptInvite(token, 'long enough secret', { client })).toBeNull();
    expect((await o.row(olive.id)).login).toEqual({ state: 'none', mail: null, expired: false });
    // One that didn’t get through afterwards is worth a word.
    await client.emailDelivery.create({
      data: {
        organizationId: o.organizationId,
        ...{ eventKey: 'failed', kind: 'ACCOUNT_INVITE', recipient: o.at('olive') },
        ...{ subject: 'Your login', body: '', status: 'FAILED', provider: 'mock' },
      },
    });
    expect((await o.row(olive.id)).login).toMatchObject({
      state: 'none',
      mail: { state: 'failed' },
    });
  });

  check('are signed out by the managers of their own landlord only', async () => {
    const o = await office();
    const elsewhere = await office();
    const olive = await elsewhere.user('olive', 'OWNER', 'scrypt$hash');
    const tess = await o.user('tess', 'TENANT', 'scrypt$hash');
    for (const id of [olive.id, tess.id, o.manager.id, 'nobody'])
      await expect(o.turnOff(id)).rejects.toMatchObject({ message: 'Owner not found.' });
    expect((await elsewhere.row(olive.id)).login.state).toBe('active');
    for (const id of [tess.id, o.manager.id])
      expect(await client.user.findUniqueOrThrow({ where: { id } })).toMatchObject({
        passwordHash: 'scrypt$hash',
      });
  });

  check('never share an email with somebody else', async () => {
    const o = await office();
    const olive = await o.save(null, 'Olive', o.at('olive'));
    for (const id of [null, olive.id]) {
      const attempt = o.save(id, 'Sam', o.at('jordan').toUpperCase());
      await expect(attempt).rejects.toThrow(EmailTakenError);
      await expect(attempt).rejects.toThrow('jordan already uses this email.');
    }
    expect(await o.row(olive.id)).toMatchObject({ name: 'Olive', email: o.at('olive') });
    expect(await o.rows()).toHaveLength(1);
    // Nor with a tenant, as long as they have a login.
    const { id: userId, email } = await o.user('tess', 'TENANT', 'scrypt$hash');
    const { organizationId } = o;
    const tess = await client.tenant.create({
      data: { organizationId, name: 'Tess', email, userId },
    });
    const attempt = o.save(olive.id, 'Olive', email);
    await expect(attempt).rejects.toThrow('tess already uses this email.');
    await turnOffLogin({ organizationId, name: 'Jordan' }, tess.id, { client });
    expect(await o.save(olive.id, 'Olive', email)).toMatchObject({ id: olive.id });
    expect(await o.save(olive.id, 'Olive', o.at('olive'))).toMatchObject({ id: olive.id });
    // With another landlord, the same person is somebody else.
    const elsewhere = await office();
    const other = await elsewhere.save(null, 'Olive Oakes', o.at('olive'));
    expect(await elsewhere.row(other.id)).toMatchObject({ email: o.at('olive') });
    expect(await o.row(olive.id)).toMatchObject({ name: 'Olive' });
  });

  check(
    'can be changed by their own organization only, and never a manager or tenant',
    async () => {
      const o = await office();
      const elsewhere = await office();
      const olive = await elsewhere.save(null, 'Olive', elsewhere.at('olive'));
      const tenant = await o.user('tess', 'TENANT');
      for (const id of [olive.id, tenant.id, o.manager.id, 'nobody']) {
        await expect(o.save(id, 'Changed', o.at('changed'))).rejects.toThrow('Owner not found.');
        await expect(o.invite(id)).rejects.toThrow('Owner not found.');
        await expect(o.remove(id)).rejects.toThrow('They own a property or were sent a lease.');
      }
      expect(await elsewhere.row(olive.id)).toMatchObject({ name: 'Olive' });
    },
  );

  check('leave the list only while nothing is theirs', async () => {
    const o = await office();
    const [olive, amir, ben] = [
      await o.save(null, 'Olive', o.at('olive')),
      await o.save(null, 'Amir', o.at('amir')),
      await o.save(null, 'Ben', o.at('ben')),
    ];
    const reason = 'They own a property or were sent a lease.';
    // One they no longer rent out is still theirs.
    const sold = await o.property('Sold house', olive.id, new Date());
    expect((await o.row(olive.id)).removable).toBe(false);
    await expect(o.remove(olive.id)).rejects.toThrow(reason);
    await client.property.update({ where: { id: sold.id }, data: { ownerId: null } });
    expect((await o.row(olive.id)).removable).toBe(true);
    await o.invite(olive.id);
    const token = await o.link(o.at('olive'));
    await o.remove(olive.id);
    expect(await readInvite(token, { client })).toBeNull();

    const home = await o.property('Maple Court');
    const unit = await client.unit.create({
      data: {
        organizationId: o.organizationId,
        propertyId: home.id,
        number: '1',
        bedrooms: 1,
        bathrooms: 1,
        listedRent: 1000,
      },
    });
    const lease = await client.lease.create({
      data: {
        organizationId: o.organizationId,
        unitId: unit.id,
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-12-31'),
        monthlyRent: 1000,
        deposit: 1000,
      },
    });
    const party = {
      role: 'OWNER',
      userId: amir.id,
      expectedName: 'Amir',
      expectedEmail: o.at('amir'),
    };
    const send = (version: number) =>
      client.leaseAgreement.create({
        data: {
          organizationId: o.organizationId,
          leaseId: lease.id,
          version,
          snapshotHash: 'a'.repeat(64),
          snapshot: { parties: [party] },
          parties: { create: party },
        },
      });
    const { id: first } = await send(1);
    expect(await o.row(amir.id)).toMatchObject({ removable: false, signing: true });
    expect(await o.row(ben.id)).toMatchObject({ removable: true, signing: false });
    await expect(o.remove(amir.id)).rejects.toThrow(reason);
    // Nothing waits for them in a version that another one took the place of, nor once they signed.
    await client.leaseAgreement.update({
      where: { id: first },
      data: { supersededAt: new Date() },
    });
    expect(await o.row(amir.id)).toMatchObject({ removable: false, signing: false });
    const { id: second } = await send(2);
    expect((await o.row(amir.id)).signing).toBe(true);
    await client.leaseAgreementParty.updateMany({
      where: { agreementId: second },
      data: {
        ...{ signedAt: new Date(), fullName: 'Amir', email: o.at('amir'), phone: '512 555 0100' },
        ...{ consent: true, consentVersion: '1', sessionIssuedAt: 1, authenticationVersion: 1 },
        ...{ authenticatedSubjectId: amir.id, authenticatedEmail: o.at('amir') },
      },
    });
    expect(await o.row(amir.id)).toMatchObject({ removable: false, signing: false });
    await o.remove(ben.id);
    expect((await o.rows()).map(({ name }) => name)).toEqual(['Amir']);
  });

  check('are told when their link ran out', async () => {
    const o = await office();
    const olive = await o.save(null, 'Olive', o.at('olive'));
    const start = Date.now();
    await o.invite(olive.id, start);
    const week = start + 7 * 24 * HOUR;
    expect((await o.row(olive.id, week - HOUR)).login.expired).toBe(false);
    expect((await o.row(olive.id, week + HOUR)).login).toMatchObject({
      state: 'invited',
      expired: true,
    });
  });

  check('become the owner of a property without changing anything else about it', async () => {
    const o = await office();
    const elsewhere = await office();
    const olive = await o.save(null, 'Olive', o.at('olive'));
    const stranger = await elsewhere.save(null, 'Zoe', elsewhere.at('zoe'));
    const tenant = await o.user('tess', 'TENANT');
    const maple = await o.property('Maple Court');
    const other = await elsewhere.property('Far away');
    const properties = propertiesDb(o.organizationId, client);
    expect(await properties.setOwner(maple.id, olive.id)).toEqual({ ok: true, id: maple.id });
    const now = await client.property.findUniqueOrThrow({ where: { id: maple.id } });
    // Nothing else about it changed.
    expect(now).toEqual({ ...maple, ownerId: olive.id, updatedAt: now.updatedAt });

    const refused = { ok: false, errors: { ownerId: 'Choose an owner from your organization' } };
    for (const id of [stranger.id, tenant.id, 'nobody'])
      expect(await properties.setOwner(maple.id, id)).toEqual(refused);
    expect(await properties.setOwner(other.id, olive.id)).toEqual({
      ok: false,
      errors: { _form: 'Property not found' },
    });
    expect((await client.property.findUniqueOrThrow({ where: { id: maple.id } })).ownerId).toBe(
      olive.id,
    );
    expect(await properties.listOwners()).toEqual([
      { id: olive.id, name: 'Olive', email: o.at('olive') },
      expect.objectContaining({ name: 'jordan' }),
    ]);
  });
});
