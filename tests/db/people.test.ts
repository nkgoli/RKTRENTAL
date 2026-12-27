import type { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { closeLease } from '@/lib/leases/close';
import { activateLease } from '@/lib/leases/service';
import {
  addPerson,
  changeDays,
  loadPeople,
  makePrimary,
  moveOut,
  othersToAdd,
  putBack,
  removePerson,
  type PeopleOptions,
} from '@/lib/leases/people';
import { createDraft, createHome } from './home';
import { createLandlord, d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

const at = (day: string) => new Date(`${day}T15:00:00.000Z`);
const now = at('2027-03-10');
const iso = (date: Date | null) => date && date.toISOString().slice(0, 10);
const BY = 'Jordan Mills';

/** Who lives together under a lease that runs, changed by a manager. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('people on a lease (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  async function landlord(client: PrismaClient) {
    const h = await createLandlord(client, now);
    const { organizationId } = h;
    const share = (leaseId: string, tenantId: string, joinedOn?: string) =>
      client.leaseTenant.create({
        data: { organizationId, leaseId, tenantId, joinedOn: joinedOn ? d(joinedOn) : null },
      });
    /** One year that Alex and Casey rent together, charged from its first month on. */
    const together = async (data: Partial<Prisma.LeaseUncheckedCreateInput> = {}) => {
      const [alex, casey] = [await h.tenant(), await h.tenant('Casey Rivera')];
      const { id, unitId } = await h.lease({
        ...{ startDate: d('2026-12-01'), endDate: d('2027-11-30'), term: 'FIXED' },
        ...{ monthlyRent: '1500.00', eSignStatus: 'NOT_SENT', tenantId: alex },
        ...data,
      });
      await share(id, casey);
      for (const month of ['2026-12-28', '2027-01-28', '2027-02-28', '2027-03-01'])
        await h.post(at(month));
      return { id, unitId, alex, casey };
    };
    /** The year after that, for the same two. */
    const renewed = async (
      { unitId, alex, casey }: Awaited<ReturnType<typeof together>>,
      data: Partial<Prisma.LeaseUncheckedCreateInput> = {},
    ) => {
      const { id } = await h.lease({
        ...{ startDate: d('2027-12-01'), endDate: d('2028-11-30'), term: 'FIXED', unitId },
        ...{ monthlyRent: '1550.00', eSignStatus: 'NOT_SENT', tenantId: alex },
        ...data,
      });
      await share(id, casey);
      return id;
    };
    const read = (id: string) => client.lease.findUniqueOrThrow({ where: { id } });
    const inOrder = {
      include: { tenant: { select: { name: true } } },
      orderBy: { tenant: { name: 'asc' } },
    } as const;
    /** Everyone on it by first name, a star at the primary tenant, and the days of their own. */
    const people = async (leaseId: string) => {
      const here = await client.leaseTenant.findMany({ where: { leaseId }, ...inOrder });
      const left = await client.formerTenant.findMany({ where: { leaseId }, ...inOrder });
      return [...here, ...left].map(({ tenant, isPrimary, joinedOn, ...one }) =>
        [
          `${tenant.name.split(' ')[0]}${isPrimary ? '*' : ''}`,
          ...(joinedOn ? [`from ${iso(joinedOn)}`] : []),
          ...('leftOn' in one ? [`until ${iso(one.leftOn as Date)}`] : []),
        ].join(' '),
      );
    };
    const ledger = async (leaseId: string) => [
      await client.charge.findMany({ where: { leaseId }, orderBy: { id: 'asc' } }),
      await client.payment.findMany({ where: { leaseId }, orderBy: { id: 'asc' } }),
    ];
    const said = async (leaseId: string) =>
      (await notesOn(client, { leaseId })).map(({ actorName, message }) => {
        expect(actorName).toBe(BY);
        return message;
      });
    const by = (over: PeopleOptions = {}) => ({ client, now, actorName: BY, ...over });
    /** A copy goes out to these people, and everyone signs it, or nobody has yet. */
    const copy = async (leaseId: string, tenantIds: string[], isSigned = true) => {
      const parties = [];
      for (const tenantId of tenantIds) {
        const { name, userId } = await client.tenant.findUniqueOrThrow({ where: { id: tenantId } });
        const email = `${tenantId}@example.test`;
        const user =
          userId ??
          (await client.user.create({ data: { organizationId, role: 'TENANT', name, email } })).id;
        await client.tenant.update({ where: { id: tenantId }, data: { userId: user, email } });
        parties.push({
          ...{ role: 'TENANT', tenantId, userId: user },
          ...{ expectedName: name, expectedEmail: email },
        });
      }
      const version = 1 + (await client.leaseAgreement.count({ where: { leaseId } }));
      const { id } = await client.leaseAgreement.create({
        data: {
          ...{ organizationId, leaseId, version, snapshotHash: 'a'.repeat(64) },
          ...{ snapshot: { parties }, parties: { create: parties } },
        },
      });
      const signedAt = at('2026-11-20');
      if (isSigned)
        for (const { userId, expectedName, expectedEmail } of parties)
          await client.leaseAgreementParty.updateMany({
            where: { agreementId: id, userId },
            data: {
              ...{ signedAt, fullName: expectedName, email: expectedEmail },
              ...{ phone: '(512) 555-0100', consent: true, consentVersion: '1' },
              ...{ authenticatedSubjectId: userId, authenticatedEmail: expectedEmail },
              ...{ authenticationVersion: 1, sessionIssuedAt: 1 },
            },
          });
      await client.lease.update({
        where: { id: leaseId },
        data: isSigned ? { eSignStatus: 'SIGNED', signedAt } : { eSignStatus: 'SENT' },
      });
      return async () => {
        const { supersededAt } = await client.leaseAgreement.findUniqueOrThrow({ where: { id } });
        return [(await read(leaseId)).eSignStatus, supersededAt ? 'superseded' : 'stands'];
      };
    };
    const autopay = async (tenantId: string, unitId: string) =>
      client.autopay.create({
        data: {
          ...{ organizationId, tenantId, unitId, paymentMethodId: await h.method(tenantId) },
          ...{ upTo: '1500.00', since: at('2026-12-02'), agreedAt: at('2026-12-02') },
        },
      });
    const stopped = async (tenantId: string) =>
      (await client.autopay.findFirstOrThrow({ where: { tenantId } })).stoppedAt;
    return {
      ...h,
      ...{ share, together, renewed, read, people, ledger, said, by, copy, autopay, stopped },
    };
  }

  it('adds somebody from today on, and leaves the rent alone', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const lease = await h.together({ occupants: 'Alex Rivera, Robin Hale, Kim Rivera' });
      await h.pay(lease.id, '1500.00', '2026-12-01');
      const before = await h.ledger(lease.id);
      expect(before[0]).toHaveLength(4);
      const robin = await h.tenant('Robin Hale');
      expect(await addPerson(organizationId, lease.id, { known: robin }, h.by())).toEqual({
        ...{ id: robin, name: 'Robin Hale', email: null },
      });
      expect(await h.people(lease.id)).toEqual(['Alex*', 'Casey', 'Robin from 2027-03-10']);
      expect(
        await client.leaseTenant.findFirst({ where: { leaseId: lease.id, tenantId: robin } }),
      ).toMatchObject({ addedAt: now, isPrimary: false });
      // A tenant isn't one of the other occupants.
      expect((await h.read(lease.id)).occupants).toBe('Alex Rivera, Kim Rivera');
      expect(await h.ledger(lease.id)).toEqual(before);
      expect(await h.said(lease.id)).toEqual(['Robin Hale added from Mar 10, 2027']);
      await h.post();
      expect(await h.ledger(lease.id)).toEqual(before);
      // Once is enough.
      await expect(
        addPerson(organizationId, lease.id, { known: robin }, h.by()),
      ).rejects.toMatchObject({ message: 'Robin Hale is on it already.', field: undefined });
    }));

  it('adds somebody new, or whoever has that name and email', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const { id, casey } = await h.together();
      await client.tenant.update({ where: { id: casey }, data: { email: 'casey@example.test' } });
      const add = (name: string, email: string | null, phone: string | null = null) =>
        addPerson(organizationId, id, { person: { name, email, phone } }, h.by());
      const sam = await add('Sam Reed', 'sam@example.test', '(512) 555-0142');
      expect(sam).toEqual({
        ...{ id: expect.any(String), name: 'Sam Reed', email: 'sam@example.test' },
      });
      expect(await client.tenant.findUnique({ where: { id: sam.id } })).toMatchObject({
        ...{ organizationId, name: 'Sam Reed', email: 'sam@example.test' },
        phone: '(512) 555-0142',
      });
      const count = () => client.tenant.count({ where: { organizationId } });
      expect(await count()).toBe(3);
      const lee = await client.tenant.create({
        data: { organizationId, name: 'Lee Park', email: 'lee@example.test' },
      });
      expect((await add('lee  park', 'lee@example.test')).id).toBe(lee.id);
      for (const [name, email, message, field] of [
        ['Somebody Else', 'casey@example.test', 'Casey Rivera has this email.', 'email0'],
        ['Casey Rivera', 'casey@example.test', 'Casey Rivera is on it already.', 'name0'],
      ])
        await expect(add(name, email)).rejects.toMatchObject({ message, field });
      expect(await count()).toBe(4);
      expect(await h.people(id)).toEqual([
        'Alex*',
        'Casey',
        'Lee from 2027-03-10',
        'Sam from 2027-03-10',
      ]);
    }));

  it('lets somebody move in on another day, as long as the lease runs by then', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const { id } = await h.together();
      const joins = async (day: string | undefined, leaseId = id, today = now) => {
        const known = await h.tenant('Robin Hale');
        const joined = day ? d(day) : undefined;
        await addPerson(organizationId, leaseId, { known, joined }, h.by({ now: today }));
        const { joinedOn } = await client.leaseTenant.findFirstOrThrow({
          where: { leaseId, tenantId: known },
        });
        return iso(joinedOn);
      };
      expect(await joins('2027-01-15')).toBe('2027-01-15');
      expect(await joins('2027-11-30')).toBe('2027-11-30');
      // From the first day on, like the others.
      expect(await joins('2026-12-01')).toBeNull();
      expect((await h.said(id)).slice(-1)).toEqual(['Robin Hale added']);
      await expect(joins('2026-11-30')).rejects.toMatchObject({
        ...{ message: 'This is before the lease started.', field: 'joined' },
      });
      await expect(joins('2027-12-01')).rejects.toMatchObject({
        ...{ message: 'Choose Nov 30, 2027 or an earlier day.', field: 'joined' },
      });
      // They still live there after the last day, as nobody else does. The day ahead is another matter.
      expect(await joins(undefined, id, at('2028-01-20'))).toBe('2028-01-20');
      await expect(joins('2028-01-21', id, at('2028-01-20'))).rejects.toMatchObject({
        message: 'Choose Jan 20, 2028 or an earlier day.',
      });
      const monthly = await h.together({ term: 'MONTHLY', endDate: d('2026-12-31') });
      expect(await joins('2029-05-01', monthly.id)).toBe('2029-05-01');
      // Before it begins, they all move in on its first day unless it says otherwise.
      const coming = await h.together({ startDate: d('2027-04-01'), endDate: d('2028-03-31') });
      expect(await joins(undefined, coming.id)).toBeNull();
      expect(await joins('2027-05-01', coming.id)).toBe('2027-05-01');
    }));

  it('lets one of them move out while the others stay', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const lease = await h.together();
      const { id, unitId, alex, casey } = lease;
      await h.autopay(alex, unitId);
      await h.autopay(casey, unitId);
      const before = await h.ledger(id);
      await moveOut(organizationId, id, alex, d('2027-03-05'), h.by());
      // Whoever stays is whom to call now.
      expect(await h.people(id)).toEqual(['Casey*', 'Alex* until 2027-03-05']);
      expect(await h.read(id)).toMatchObject({ status: 'ACTIVE', moveOutDate: null });
      expect((await client.unit.findUniqueOrThrow({ where: { id: unitId } })).status).toBe(
        'OCCUPIED',
      );
      expect(await h.stopped(alex)).toEqual(now);
      expect(await h.stopped(casey)).toBeNull();
      expect(await h.said(id)).toEqual(['Alex Rivera moved out Mar 5, 2027']);
      for (const month of ['2027-04-01']) await h.post(at(month));
      expect(await h.rent(id)).toEqual([
        ...['2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01'],
      ]);
      expect((await h.ledger(id))[0]).toEqual(expect.arrayContaining<unknown>(before[0]));

      // The last one ends the lease instead.
      for (const leave of [
        () => moveOut(organizationId, id, casey, d('2027-03-05'), h.by()),
        () => removePerson(organizationId, id, casey, h.by()),
      ])
        await expect(leave()).rejects.toMatchObject({
          message: 'Casey Rivera is the only tenant. End the lease instead.',
        });
      await expect(
        moveOut(organizationId, id, alex, d('2027-03-05'), h.by()),
      ).rejects.toMatchObject({ message: 'This has changed. Reload the page.' });
      expect(await h.said(id)).toHaveLength(1);
    }));

  it('knows on which days somebody can have left', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const { id, casey } = await h.together();
      const robin = await h.tenant('Robin Hale');
      await h.share(id, robin, '2027-02-10');
      const leaves = (tenantId: string, day: string, leaseId = id, today = now) =>
        moveOut(organizationId, leaseId, tenantId, d(day), h.by({ now: today }));
      for (const [tenantId, day, message] of [
        [casey, '2027-03-11', 'Choose today or an earlier day.'],
        [casey, '2026-11-30', 'This is before the lease started.'],
        [robin, '2027-02-09', 'This is before they moved in.'],
      ])
        await expect(leaves(tenantId, day)).rejects.toMatchObject({ message, field: 'left' });
      expect(await h.people(id)).toEqual(['Alex*', 'Casey', 'Robin from 2027-02-10']);
      await leaves(robin, '2027-02-10');
      await leaves(casey, '2027-03-10');
      expect(await h.people(id)).toEqual([
        ...['Alex*', 'Casey until 2027-03-10', 'Robin from 2027-02-10 until 2027-02-10'],
      ]);

      // After another lease has begun there, nobody was there under this one.
      const other = await h.together();
      await h.renewed(other);
      await expect(
        leaves(other.casey, '2027-12-02', other.id, at('2027-12-10')),
      ).rejects.toMatchObject({ message: 'Choose Nov 30, 2027 or an earlier day.' });
      await leaves(other.casey, '2027-11-30', other.id, at('2027-12-10'));
      // Nobody has lived there before it begins. They can only be taken off it.
      const coming = await h.together({ startDate: d('2027-04-01'), endDate: d('2028-03-31') });
      await expect(leaves(coming.casey, '2027-03-10', coming.id)).rejects.toMatchObject({
        message: 'This has changed. Reload the page.',
      });
      await removePerson(organizationId, coming.id, coming.casey, h.by());
      expect(await h.people(coming.id)).toEqual(['Alex*']);
    }));

  it('puts somebody back who hasn’t left after all', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const { id, unitId, alex } = await h.together();
      const entry = () =>
        client.leaseTenant.findFirstOrThrow({ where: { leaseId: id, tenantId: alex } });
      await client.leaseTenant.updateMany({
        where: { leaseId: id, tenantId: alex },
        data: { joinedOn: d('2026-12-20'), addedAt: at('2026-12-18') },
      });
      const before = await entry();
      await h.autopay(alex, unitId);
      await moveOut(organizationId, id, alex, d('2027-03-05'), h.by());
      await putBack(organizationId, id, alex, h.by());
      expect(await h.people(id)).toEqual(['Alex* from 2026-12-20', 'Casey']);
      expect(await entry()).toEqual(before);
      // Only they turn it on again.
      expect(await h.stopped(alex)).toEqual(now);
      expect(await h.said(id)).toEqual([
        'Alex Rivera moved out Mar 5, 2027',
        'Move-out of Alex Rivera undone',
      ]);
      await expect(putBack(organizationId, id, alex, h.by())).rejects.toMatchObject({
        message: 'This has changed. Reload the page.',
      });
    }));

  it('keeps the first day of somebody who moves out, comes back and leaves again', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const { id, casey } = await h.together();
      await moveOut(organizationId, id, casey, d('2027-01-20'), h.by());
      const again = { known: casey, joined: d('2027-02-15') };
      await addPerson(organizationId, id, again, h.by());
      // What was before can't be taken back now.
      await expect(putBack(organizationId, id, casey, h.by())).rejects.toMatchObject({
        message: 'This has changed. Reload the page.',
      });
      expect(await loadPeople(organizationId, id, { client, now, money: true })).toMatchObject({
        renters: [
          { name: 'Alex Rivera', since: '2026-12-01', left: null },
          { name: 'Casey Rivera', since: '2027-02-15', left: null },
        ],
      });
      await moveOut(organizationId, id, casey, d('2027-03-08'), h.by());
      expect(await h.people(id)).toEqual(['Alex*', 'Casey until 2027-03-08']);
    }));

  it('takes somebody off who was entered by mistake', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const { id, unitId, alex, casey } = await h.together();
      const robin = await h.tenant('Robin Hale');
      await h.share(id, robin, '2027-02-10');
      await h.autopay(casey, unitId);
      await h.pay(id, '1500.00', '2026-12-01');
      const before = await h.ledger(id);
      await removePerson(organizationId, id, casey, h.by());
      expect(await h.people(id)).toEqual(['Alex*', 'Robin from 2027-02-10']);
      expect(await h.stopped(casey)).toEqual(now);
      expect(await client.tenant.count({ where: { id: casey } })).toBe(1);
      // Somebody was there from the first day on, whoever is left.
      await removePerson(organizationId, id, alex, h.by());
      expect(await h.people(id)).toEqual(['Robin*']);
      expect(await h.ledger(id)).toEqual(before);
      expect(await h.said(id)).toEqual(['Casey Rivera removed', 'Alex Rivera removed']);
    }));

  it('corrects the days somebody moved in and out', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const { id, alex, casey } = await h.together();
      const days = (tenantId: string, change: { joined?: string; left?: string }) =>
        changeDays(
          organizationId,
          id,
          tenantId,
          {
            ...(change.joined && { joined: d(change.joined) }),
            ...(change.left && { left: d(change.left) }),
          },
          h.by(),
        );
      await days(casey, { joined: '2027-01-10' });
      expect(await h.people(id)).toEqual(['Alex*', 'Casey from 2027-01-10']);
      await expect(days(alex, { joined: '2027-01-02' })).rejects.toMatchObject({
        ...{ message: 'Nobody else was there from the start.', field: 'joined' },
      });
      for (const [joined, message] of [
        ['2026-11-30', 'This is before the lease started.'],
        ['2027-12-01', 'Choose Nov 30, 2027 or an earlier day.'],
      ])
        await expect(days(casey, { joined })).rejects.toMatchObject({ message, field: 'joined' });
      // The day they left is only known of those who have.
      await days(casey, { left: '2027-02-01' });
      expect(await h.people(id)).toEqual(['Alex*', 'Casey from 2027-01-10']);

      await moveOut(organizationId, id, casey, d('2027-03-05'), h.by());
      await days(casey, { left: '2027-03-01' });
      await days(casey, { joined: '2026-12-01', left: '2027-02-27' });
      await days(casey, { joined: '2026-12-01', left: '2027-02-27' });
      expect(await h.people(id)).toEqual(['Alex*', 'Casey until 2027-02-27']);
      for (const [change, message, field] of [
        [{ left: '2027-03-11' }, 'Choose today or an earlier day.', 'left'],
        [{ left: '2026-11-30' }, 'This is before the lease started.', 'left'],
        [{ joined: '2027-02-28' }, 'This is after they moved out.', 'joined'],
        [{ joined: '2027-02-28', left: '2027-02-01' }, 'This is before they moved in.', 'left'],
      ] as const)
        await expect(days(casey, change)).rejects.toMatchObject({ message, field });
      expect(await h.said(id)).toEqual([
        'Casey Rivera moved in Dec 1, 2026 → Jan 10, 2027',
        'Casey Rivera moved out Mar 5, 2027',
        'Casey Rivera moved out Mar 5, 2027 → Mar 1, 2027',
        'Casey Rivera moved in Jan 10, 2027 → Dec 1, 2026 · Casey Rivera moved out Mar 1, 2027 → Feb 27, 2027',
      ]);
    }));

  it('makes another one the primary tenant, on the next lease as well', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const lease = await h.together();
      const next = await h.renewed(lease);
      const stands = await h.copy(lease.id, [lease.alex, lease.casey]);
      await makePrimary(organizationId, lease.id, lease.casey, h.by());
      await makePrimary(organizationId, lease.id, lease.casey, h.by());
      for (const id of [lease.id, next]) {
        expect(await h.people(id)).toEqual(['Alex', 'Casey*']);
        expect(await h.said(id)).toEqual(['Primary tenant: Casey Rivera']);
      }
      // Nobody signed whom to call first.
      expect(await stands()).toEqual(['SIGNED', 'stands']);
      const robin = await h.tenant('Robin Hale');
      await expect(makePrimary(organizationId, lease.id, robin, h.by())).rejects.toMatchObject({
        message: 'This has changed. Reload the page.',
      });
    }));

  it('does the same on the lease that follows, where that is asked', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const lease = await h.together();
      const { id, unitId, casey } = lease;
      const next = await h.renewed(lease);
      const both = async () => [await h.people(id), await h.people(next)];
      const [robin, sam] = [await h.tenant('Robin Hale'), await h.tenant('Sam Reed')];
      await addPerson(organizationId, id, { known: robin }, h.by({ next: true }));
      await addPerson(organizationId, id, { known: sam }, h.by());
      expect(await both()).toEqual([
        ['Alex*', 'Casey', 'Robin from 2027-03-10', 'Sam from 2027-03-10'],
        ['Alex*', 'Casey', 'Robin'],
      ]);
      // Whoever goes on from there pays that rent as well.
      await h.autopay(casey, unitId);
      await moveOut(organizationId, id, casey, d('2027-03-09'), h.by());
      expect(await h.stopped(casey)).toBeNull();
      await putBack(organizationId, id, casey, h.by({ next: true }));
      expect(await h.said(next)).toEqual(['Robin Hale added']);
      await moveOut(organizationId, id, casey, d('2027-03-09'), h.by({ next: true }));
      expect(await h.stopped(casey)).toEqual(now);
      await removePerson(organizationId, id, robin, h.by({ next: true }));
      expect(await both()).toEqual([
        ['Alex*', 'Sam from 2027-03-10', 'Casey until 2027-03-09'],
        ['Alex*'],
      ]);
      expect(await h.said(next)).toEqual([
        ...['Robin Hale added', 'Casey Rivera removed', 'Robin Hale removed'],
      ]);
      // One that is theirs alone stays theirs.
      await moveOut(organizationId, id, lease.alex, d('2027-03-09'), h.by({ next: true }));
      expect(await both()).toEqual([
        ['Sam* from 2027-03-10', 'Alex* until 2027-03-09', 'Casey until 2027-03-09'],
        ['Alex*'],
      ]);
      // And it isn't what follows for those who are here now.
      await putBack(organizationId, id, casey, h.by({ next: true }));
      expect((await both())[1]).toEqual(['Alex*']);
    }));

  it('asks what becomes of the signatures, wherever they name others', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const { id, alex, casey } = await h.together();
      const stands = await h.copy(id, [alex, casey]);
      const known = await h.tenant('Robin Hale');
      const add = (signatures: PeopleOptions['signatures']) =>
        addPerson(organizationId, id, { known }, h.by({ signatures }));
      await expect(add('ask')).rejects.toMatchObject({
        ...{ message: 'Choose one.', field: 'signatures' },
      });
      expect(await h.people(id)).toEqual(['Alex*', 'Casey']);
      expect(await h.said(id)).toEqual([]);
      await add('keep');
      expect(await stands()).toEqual(['SIGNED', 'stands']);
      // Afterwards it names the same people again, so there is nothing to ask.
      await removePerson(organizationId, id, known, h.by({ signatures: 'ask' }));
      expect(await stands()).toEqual(['SIGNED', 'stands']);
      const left = d('2027-03-05');
      await moveOut(organizationId, id, casey, left, h.by({ signatures: 'keep' }));
      await putBack(organizationId, id, casey, h.by({ signatures: 'ask' }));
      expect(await stands()).toEqual(['SIGNED', 'stands']);
      await moveOut(organizationId, id, casey, left, h.by({ signatures: 'again' }));
      expect(await stands()).toEqual(['NOT_SENT', 'superseded']);
      expect((await h.read(id)).signedAt).toBeNull();
      // By now nothing is signed.
      await putBack(organizationId, id, casey, h.by({ signatures: 'ask' }));
      expect(await h.said(id)).toEqual([
        'Robin Hale added from Mar 10, 2027 · Signatures kept',
        'Robin Hale removed',
        'Casey Rivera moved out Mar 5, 2027 · Signatures kept',
        'Move-out of Casey Rivera undone',
        'Casey Rivera moved out Mar 5, 2027 · To be signed again',
        'Move-out of Casey Rivera undone',
      ]);
    }));

  it('asks nothing about the signatures of a lease that another has taken over from', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const lease = await h.together();
      const stands = await h.copy(lease.id, [lease.alex, lease.casey]);
      await h.renewed(lease);
      const later = { now: at('2028-01-10'), signatures: 'ask' } as const;
      // Nobody signs it again: this only puts right who had it.
      await removePerson(organizationId, lease.id, lease.casey, h.by(later));
      expect(await h.people(lease.id)).toEqual(['Alex*']);
      expect(await stands()).toEqual(['SIGNED', 'stands']);
      expect(await h.said(lease.id)).toEqual(['Casey Rivera removed']);
    }));

  it('takes back what is out for signature, and leaves what was signed elsewhere', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const { id, alex, casey } = await h.together();
      const stands = await h.copy(id, [alex, casey], false);
      const known = await h.tenant('Robin Hale');
      await addPerson(organizationId, id, { known }, h.by({ signatures: 'ask' }));
      expect(await stands()).toEqual(['NOT_SENT', 'superseded']);
      expect(await h.said(id)).toEqual(['Robin Hale added from Mar 10, 2027']);
      // Signed without a record of it, or on paper: nothing here could be signed again.
      for (const eSignStatus of ['SIGNED', 'SIGNED_ELSEWHERE'] as const) {
        const signedAt = at('2026-11-20');
        const other = await h.together({ eSignStatus, signedAt });
        await addPerson(organizationId, other.id, { known }, h.by({ signatures: 'ask' }));
        await moveOut(organizationId, other.id, other.casey, d('2027-03-05'), h.by());
        expect(await h.read(other.id)).toMatchObject({ eSignStatus, signedAt });
      }
    }));

  it('asks about the signatures of the next lease too, before anything is changed', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const lease = await h.together();
      const next = await h.renewed(lease);
      const stands = await h.copy(next, [lease.alex, lease.casey]);
      const leaves = (options: PeopleOptions) =>
        moveOut(organizationId, lease.id, lease.casey, d('2027-03-05'), h.by(options));
      await expect(leaves({ next: true, signatures: 'ask' })).rejects.toMatchObject({
        field: 'signatures',
      });
      expect(await h.people(lease.id)).toEqual(['Alex*', 'Casey']);
      expect(await h.said(lease.id)).toEqual([]);
      await leaves({ next: true, signatures: 'again' });
      expect(await stands()).toEqual(['NOT_SENT', 'superseded']);
      expect(await h.said(lease.id)).toEqual(['Casey Rivera moved out Mar 5, 2027']);
      expect(await h.said(next)).toEqual(['Casey Rivera removed · To be signed again']);
    }));

  it('says the new names in the wording that isn’t signed yet', () =>
    rolledBack(prisma, async (client) => {
      const h = await createHome(client);
      const { organizationId, account } = h;
      const { leaseId } = await createDraft(client, h);
      const today = at('2070-02-10');
      await activateLease(organizationId, leaseId, client);
      const wording = async () => {
        const { termsSnapshot } = await client.lease.findUniqueOrThrow({ where: { id: leaseId } });
        return JSON.stringify(termsSnapshot);
      };
      expect(await wording()).toContain(account.name);
      expect(await wording()).not.toContain('Robin Hale');
      const { id: known } = await client.tenant.create({
        data: { organizationId, name: 'Robin Hale' },
      });
      await addPerson(organizationId, leaseId, { known }, { client, now: today });
      expect(await wording()).toContain('Robin Hale');
      await removePerson(organizationId, leaseId, h.tenant.id, { client, now: today });
      expect(await wording()).not.toContain(account.name);
    }));

  it('says all of it for the forms', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const lease = await h.together();
      const { id, unitId, alex, casey } = lease;
      const next = await h.renewed(lease);
      const robin = await h.tenant('Robin Hale');
      await h.share(id, robin, '2027-02-10');
      await h.copy(id, [alex, casey]);
      await h.copy(next, [alex, casey], false);
      await h.autopay(alex, unitId);
      await h.autopay(casey, unitId);
      const view = (over: { money?: boolean; now?: Date } = {}, leaseId = id) =>
        loadPeople(organizationId, leaseId, { client, now, money: true, ...over });
      const first = { since: '2026-12-01', left: null, autopay: true };
      expect(await view()).toEqual({
        ...{ people: [alex, casey, robin], signing: 'signed', signers: expect.any(Array) },
        ...{ today: '2027-03-10', start: '2026-12-01', last: '2027-11-30', started: true },
        renters: [
          { id: alex, name: 'Alex Rivera', ...first },
          { id: casey, name: 'Casey Rivera', ...first },
          {
            ...{ id: robin, name: 'Robin Hale' },
            ...{ since: '2027-02-10', left: null, autopay: false },
          },
        ],
        later: [{ people: [alex, casey], signing: 'sent', signers: expect.any(Array) }],
      });
      expect((await view())!.signers.toSorted()).toEqual([alex, casey].toSorted());
      // Whoever doesn't keep the books isn't told how somebody pays.
      expect((await view({ money: false }))!.renters.map(({ autopay }) => autopay)).toEqual([
        ...[false, false, false],
      ]);
      await moveOut(organizationId, id, casey, d('2027-03-05'), h.by({ next: true }));
      const later = await view();
      expect(later!.renters.at(-1)).toEqual({
        ...{ id: casey, name: 'Casey Rivera' },
        ...{ since: '2026-12-01', left: '2027-03-05', autopay: true },
      });
      expect(later).toMatchObject({ signing: null, later: [{ people: [alex], signing: null }] });
      // Once the next one has begun, nothing follows, and this one isn't signed again.
      const begun = await view({ now: at('2027-12-05') });
      expect(begun).toMatchObject({ last: '2027-11-30', later: [] });
      expect(await view({ now: at('2027-12-05') }, next)).toMatchObject({ last: '2028-11-30' });

      expect(await othersToAdd(organizationId, id, client)).toEqual([
        { id: casey, name: 'Casey Rivera', email: `${casey}@example.test` },
      ]);

      const { organizationId: elsewhere, tenant } = await createLandlord(client, now);
      expect(await loadPeople(elsewhere, id, { client, now, money: true })).toBeNull();
      const theirs = await tenant('Pat Doe');
      expect(await othersToAdd(elsewhere, id, client)).toEqual([
        { id: theirs, name: 'Pat Doe', email: null },
      ]);
    }));

  it('changes nothing on a lease that is over, or of another landlord', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const other = await landlord(client);
      const { organizationId } = h;
      const lease = await h.together();
      const { id, casey } = lease;
      const theirs = await other.tenant('Pat Doe');
      const known = await h.tenant('Robin Hale');
      const every = (org: string) => [
        () => addPerson(org, id, { known: org === organizationId ? known : theirs }, h.by()),
        () => moveOut(org, id, casey, d('2027-03-05'), h.by()),
        () => removePerson(org, id, casey, h.by()),
        () => putBack(org, id, casey, h.by()),
        () => makePrimary(org, id, casey, h.by()),
        () => changeDays(org, id, casey, { joined: d('2027-01-10') }, h.by()),
      ];
      const refused = { message: 'This has changed. Reload the page.' };
      for (const run of every(other.organizationId))
        await expect(run()).rejects.toMatchObject(refused);
      await expect(addPerson(organizationId, id, { known: theirs }, h.by())).rejects.toMatchObject({
        message: 'A tenant is gone. Reload the page.',
      });
      expect(await h.people(id)).toEqual(['Alex*', 'Casey']);

      const row = await client.lease.findUniqueOrThrow({ where: { id } });
      await client.$transaction((tx) =>
        closeLease(tx, organizationId, row, 'ENDED', d('2027-03-10'), d('2027-03-10'), BY),
      );
      for (const run of every(organizationId)) await expect(run()).rejects.toMatchObject(refused);
      expect(await h.people(id)).toEqual(['Alex*', 'Casey']);
      expect(await loadPeople(organizationId, id, { client, now, money: true })).toBeNull();
    }));
});
