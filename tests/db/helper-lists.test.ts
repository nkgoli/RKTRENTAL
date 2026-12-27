import type { PrismaClient, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import type { Area } from '@/lib/auth/areas';
import { connect } from '@/lib/db/connect';
import { loadLeasing } from '@/lib/leasing/load';
import { createFileAccess, type TargetLookup } from '@/lib/storage/access';
import { listedFor } from '@/lib/storage/lists';
import { organizationTenants } from '@/lib/tenants/queries';
import { helper, manager } from '../support/team';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';
import { stayLandlord } from './stay-landlord';

const now = new Date('2026-12-24T15:00:00.000Z');

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'the lists of a helper who finds tenants (PostgreSQL)',
  () => {
    const prisma = connect();
    afterAll(() => prisma.$disconnect());
    const check = (title: string, run: (client: PrismaClient) => Promise<void>) =>
      it(title, () => rolledBack(prisma, run));

    check('have the files they can open, and no others', async (client) => {
      const h = await stayLandlord(client, now);
      const { organizationId } = h;
      const { id: leaseId, unitId } = await h.lives([h.alex], '2026-01-01');
      const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: unitId } });
      const add = (name: string, over: Partial<Prisma.DocumentUncheckedCreateInput>) =>
        client.document.create({
          data: {
            organizationId,
            name,
            kind: 'OTHER',
            storageKey: randomUUID(),
            sizeBytes: 1,
            mimeType: 'application/pdf',
            ...over,
          },
        });
      await add('lease', { leaseId, kind: 'LEASE' });
      await add('lease photo', { leaseId, kind: 'PHOTO' });
      await add('building paper', { propertyId });
      await add('home photo', { unitId, kind: 'PHOTO' });

      const broken = await add('repair photo', { unitId, kind: 'PHOTO' });
      const request = await client.maintenanceRequest.create({
        data: { organizationId, propertyId, unitId, title: 'Leak' },
      });
      await client.maintenancePhoto.create({
        data: {
          organizationId,
          maintenanceRequestId: request.id,
          documentId: broken.id,
          storageKey: randomUUID(),
          sizeBytes: 1,
          mimeType: 'image/png',
        },
      });
      const cost = await client.expense.create({
        data: {
          organizationId,
          propertyId,
          category: 'REPAIRS',
          amount: '10',
          occurredOn: d('2026-12-01'),
          description: 'Tap',
        },
      });
      await add('receipt', { expenseId: cost.id, kind: 'RECEIPT' });
      const letter = await add('letter', { leaseId, kind: 'NOTICE' });
      const settled = await client.depositReturn.create({
        data: { organizationId, leaseId, letterId: letter.id },
      });
      const paint = await client.depositDeduction.create({
        data: { organizationId, returnId: settled.id, what: 'Paint', amount: '10' },
      });
      await add('invoice', { depositDeductionId: paint.id, kind: 'RECEIPT' });
      const room = await h.room(await h.start(h.jordan, leaseId), 'Kitchen');
      const entry = await client.conditionEntry.create({
        data: { organizationId, roomId: room, side: 'LANDLORD', by: 'Jordan', byId: h.jordan.id },
      });
      await add('move photo', { conditionEntryId: entry.id, kind: 'PHOTO' });

      const all = await client.document.findMany({
        where: { organizationId },
        include: {
          maintenancePhoto: { select: { id: true } },
          depositLetterOf: { select: { id: true } },
        },
        orderBy: { name: 'asc' },
      });
      expect(all).toHaveLength(9);
      // Only whose work a file is matters here: all of it is this landlord's.
      const there = async () => true;
      const access = createFileAccess({
        leaseExists: there,
        signedFileExists: there,
        propertyExists: there,
        unitExists: there,
        expenseExists: there,
        conditionExists: there,
        deductionExists: there,
        messageExists: there,
        ruleExists: there,
      } satisfies TargetLookup);
      const listed = async (who: ReturnType<typeof helper | typeof manager>) =>
        (
          await client.document.findMany({
            where: { organizationId, ...listedFor(who) },
            orderBy: { name: 'asc' },
          })
        ).map(({ name }) => name);
      const theirs = ['building paper', 'home photo', 'lease', 'lease photo'];
      expect(await listed(manager(organizationId))).toEqual(
        [...theirs, 'letter', 'repair photo'].sort(),
      );
      const combinations: Area[][] = [
        ['LEASING'],
        ['LEASING', 'REPAIRS'],
        ['LEASING', 'MONEY'],
        ['LEASING', 'REPAIRS', 'MONEY'],
      ];
      for (const areas of combinations) {
        const who = { ...helper(organizationId, ...areas), subjectId: 'hope' };
        const opens = [];
        for (const { sizeBytes, ...doc } of all)
          if (await access.canAccessDocument(who, { ...doc, sizeBytes: Number(sizeBytes) }))
            opens.push(doc);
        // What stands with a cost, a deduction or a move is opened there.
        const inLists = opens.filter(
          (doc) => !doc.expenseId && !doc.depositDeductionId && !doc.conditionEntryId,
        );
        expect(await listed(who), areas.join()).toEqual(inLists.map(({ name }) => name));
      }
      expect(await listed(helper(organizationId, 'LEASING'))).toEqual(theirs);
    });

    check('have the tenants, without what they owe', async (client) => {
      const h = await createLandlord(client, now);
      const { organizationId } = h;
      const late = await h.lease({ startDate: d('2026-10-01'), endDate: d('2027-09-30') });
      await h.post(now);
      await h.pay(late.id, '100.00', '2026-12-02');
      const gone = await h.lease({
        tenantId: await h.tenant('Zoe Gone'),
        startDate: d('2025-01-01'),
        endDate: d('2025-12-31'),
        status: 'ENDED',
      });
      await client.charge.create({
        data: {
          organizationId,
          leaseId: gone.id,
          amount: '70.00',
          dueDate: d('2025-12-01'),
          description: 'Cleaning',
          kind: 'OTHER',
        },
      });
      const lists = async (money: boolean) => {
        const tenants = organizationTenants(organizationId, client, now, { money });
        const { rows } = await tenants.list();
        const detail = (await tenants.detail(late.tenantId))!;
        return {
          rows: rows.map(({ name, status, balanceCents, owes }) => [
            name,
            status,
            balanceCents,
            owes.length,
          ]),
          stats: await tenants.stats(),
          page: {
            status: detail.status,
            cents: detail.balanceCents,
            owes: detail.owes.length,
            rows: detail.leases.flatMap(({ charges, payments }) => [...charges, ...payments])
              .length,
          },
        };
      };
      const all = await lists(true);
      expect(all.rows).toEqual([
        ['Alex Rivera', 'LATE', expect.any(Number), 1],
        ['Zoe Gone', 'PAST', 7_000, 1],
      ]);
      expect(all.stats).toMatchObject({ activeTenants: 1, owingTenants: 1, pastOwedCents: 7_000 });
      expect(all.page).toMatchObject({ status: 'LATE', owes: 1 });
      expect(all.page.cents).toBeGreaterThan(0);

      const theirs = await lists(false);
      expect(theirs.rows).toEqual([
        ['Alex Rivera', 'CURRENT', 0, 0],
        ['Zoe Gone', 'PAST', 0, 0],
      ]);
      expect(theirs.stats).toEqual({
        ...all.stats,
        outstandingCents: 0,
        owingTenants: 0,
        pastOwedCents: 0,
      });
      expect(theirs.page).toEqual({ status: 'CURRENT', cents: 0, owes: 0, rows: 0 });
    });

    check('have every home to fill and every lease to renew', async (client) => {
      const h = await createLandlord(client, now);
      const { organizationId } = h;
      const ending = await h.lease({
        startDate: d('2026-01-15'),
        endDate: d('2027-01-14'),
        term: 'FIXED',
      });
      await h.post(now);
      const vacant = await h.home();
      const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: vacant } });
      for (const unitId of [vacant, ending.unitId])
        await client.maintenanceRequest.create({
          data: { organizationId, propertyId, unitId, title: 'Leak', priority: 'URGENT' },
        });

      const all = await loadLeasing(manager(organizationId), now, { client });
      expect(all.openings.map(({ group, home }) => [group, home.id])).toEqual(
        expect.arrayContaining([
          ['fill', vacant],
          ['renew', ending.unitId],
        ]),
      );
      const rented = ({ openings }: typeof all) =>
        openings.find(({ home }) => home.id === ending.unitId)!.home;
      expect(rented(all)).toMatchObject({ state: 'late' });
      expect(rented(all).repairs).toHaveLength(1);

      const theirs = await loadLeasing(helper(organizationId, 'LEASING'), now, { client });
      expect(rented(theirs)).toMatchObject({ state: 'none', owesCents: 0, year: [], repairs: [] });
      // All that makes an opening is there: only the homes themselves are cut.
      const without = ({ openings, ...rest }: typeof all) => ({
        ...rest,
        openings: openings.map(({ home, ...opening }) => ({ ...opening, home: home.id })),
      });
      expect(without(theirs)).toEqual(without(all));
    });
  },
);
