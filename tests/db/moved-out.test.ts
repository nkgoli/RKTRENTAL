import { PrismaClient, type PaymentStatus, type Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { afterAll, describe, expect, it } from 'vitest';
import { loadCollectionSeries, loadDashboardData } from '../../src/lib/dashboard/queries';
import { ensureLeaseSetupCharges } from '../../src/lib/ledger/lease-setup';
import { loadPropertyLedger, refundPayment, rentKey } from '../../src/lib/ledger';
import { terminateLease } from '../../src/lib/leases/service';
import { MockPaymentsProvider } from '../../src/lib/providers/mock';
import { loadTenantPayView, payRent } from '../../src/lib/tenant-pay';
import {
  findTenantLeaseForPortal,
  loadFormerHome,
  loadTenantHome,
  loadTenantLease,
  readTenantUnitPhoto,
} from '../../src/lib/tenant-portal';
import { organizationTenants } from '../../src/lib/tenants/queries';
import { moveOutTenant } from '../../src/lib/tenants/service';
import { rolledBack } from './rolled-back';

/** Moving out does not settle anything. It does not make anybody owe anything new either. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'somebody who moved out (PostgreSQL)',
  () => {
    const prisma = new PrismaClient();
    afterAll(() => prisma.$disconnect());

    const now = new Date('2026-10-20T15:00:00.000Z');
    const d = (day: string) => new Date(`${day}T00:00:00.000Z`);

    async function landlord(client: PrismaClient) {
      const organizationId = `moved-out-${randomUUID()}`;
      await client.organization.create({ data: { id: organizationId, name: 'Moved out' } });
      const property = await client.property.create({
        data: {
          organizationId,
          name: 'Maple Court',
          type: 'MULTI_UNIT',
          street: '1 Maple St',
          city: 'Austin',
          state: 'TX',
          postalCode: '78701',
        },
      });
      let units = 0;
      const person = (name: string) => client.tenant.create({ data: { organizationId, name } });
      const lease = async (names: string[], data: Partial<Prisma.LeaseUncheckedCreateInput>) => {
        const unit = await client.unit.create({
          data: {
            organizationId,
            propertyId: property.id,
            number: String((units += 1)),
            status: 'OCCUPIED',
          },
        });
        const row = await client.lease.create({
          data: {
            organizationId,
            unitId: unit.id,
            startDate: d('2025-10-01'),
            endDate: d('2026-09-30'),
            monthlyRent: '1000.00',
            deposit: '900.00',
            status: 'ENDED',
            eSignStatus: 'SIGNED',
            ...data,
          },
        });
        const people = [];
        for (const name of names) {
          const tenant = await person(name);
          people.push(tenant);
          await client.leaseTenant.create({
            data: { organizationId, leaseId: row.id, tenantId: tenant.id },
          });
        }
        const tenantId = people[0]?.id ?? '';
        const scope = { role: 'TENANT' as const, organizationId, tenantId, subjectId: 'user' };
        return { id: row.id, unitId: unit.id, tenantId, scope };
      };
      const charge = (
        leaseId: string,
        amount: string,
        due: string,
        kind: 'RENT' | 'DEPOSIT' = 'RENT',
      ) =>
        client.charge.create({
          data: {
            organizationId,
            leaseId,
            amount,
            dueDate: d(due),
            kind,
            description: kind === 'RENT' ? rentKey(leaseId, due.slice(0, 7)) : 'Security deposit',
          },
        });
      const pay = (
        leaseId: string,
        amount: string,
        at: string,
        status: PaymentStatus = 'SUCCEEDED',
      ) =>
        client.payment.create({
          data: {
            organizationId,
            leaseId,
            amount,
            status,
            paidAt: d(at),
            refundedAt: status === 'REFUNDED' ? d(at) : null,
            createdAt: d(at),
          },
        });
      return { organizationId, propertyId: property.id, lease, charge, pay };
    }

    it('still owes what was open, once per lease, and is listed first', async () => {
      await rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        await h.lease(['Abe Settled'], {});
        const zoe = await h.lease(['Zoe Owing'], {});
        await h.charge(zoe.id, '1000.00', '2026-09-01');
        await h.pay(zoe.id, '358.00', '2026-09-03');
        const pair = await h.lease(['Kim Pair', 'Lee Pair'], { status: 'TERMINATED' });
        await h.charge(pair.id, '500.00', '2026-09-01');
        const late = await h.lease(['Nora Now'], { status: 'ACTIVE', endDate: d('2027-09-30') });
        await h.charge(late.id, '250.00', '2026-10-01');
        // Nora also left something on the home she rented before.
        const before = await h.lease(['Someone Else'], {});
        await h.charge(before.id, '70.00', '2026-09-01');
        await client.leaseTenant.create({
          data: { organizationId: h.organizationId, leaseId: before.id, tenantId: late.tenantId },
        });

        const directory = organizationTenants(h.organizationId, client, now);
        const past = await directory.list({ status: 'past' });
        expect(past.rows.map((r) => [r.name, r.balanceCents])).toEqual([
          ['Zoe Owing', 64_200],
          ['Kim Pair', 50_000],
          ['Lee Pair', 50_000],
          ['Someone Else', 7_000],
          ['Abe Settled', 0],
        ]);
        expect(past.rows.every((r) => r.status === 'PAST')).toBe(true);
        const [nora] = (await directory.list({ status: 'late' })).rows;
        expect(nora).toMatchObject({
          balanceCents: 32_000,
          owes: [
            { leaseId: late.id, cents: 25_000 },
            { leaseId: before.id, cents: 7_000 },
          ],
        });
        expect(await directory.stats()).toMatchObject({
          activeTenants: 1,
          owingTenants: 1,
          outstandingCents: 32_000,
          // Kim and Lee owe the same $500, and the $70 is counted with Nora.
          pastOwedCents: 114_200,
        });

        const page = (await directory.detail(zoe.tenantId))!;
        expect(page).toMatchObject({ status: 'PAST', balanceCents: 64_200 });
        expect(page.owes.map(({ lease, cents }) => [lease.id, cents])).toEqual([[zoe.id, 64_200]]);
        // The same as the property's own books.
        const { endedBalanceCents } = await loadPropertyLedger(
          h.organizationId,
          { propertyId: h.propertyId },
          now,
          client,
        );
        expect(endedBalanceCents).toBe(121_200);
      });
    });

    it('is not late with rent that nobody owes on an earlier home', async () => {
      await rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        // October was charged before they moved in September. What they owe there is the deposit.
        const before = await h.lease(['Max Moved'], {});
        await h.charge(before.id, '900.00', '2025-10-01', 'DEPOSIT');
        await h.charge(before.id, '1000.00', '2026-10-01');
        const home = await h.lease([], { status: 'ACTIVE', endDate: d('2027-09-30') });
        await client.leaseTenant.create({
          data: { organizationId: h.organizationId, leaseId: home.id, tenantId: before.tenantId },
        });
        const directory = organizationTenants(h.organizationId, client, now);
        const max = { status: 'CURRENT', balanceCents: 90_000 };
        expect(await directory.detail(before.tenantId)).toMatchObject(max);
        expect((await directory.list()).rows).toMatchObject([max]);
      });
    });

    it('owes nothing for a returned deposit, a month after leaving or a lease that never began', async () => {
      await rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const deposit = await h.lease(['Dana Deposit'], {});
        await h.charge(deposit.id, '900.00', '2025-10-01', 'DEPOSIT');
        await h.charge(deposit.id, '1000.00', '2025-10-01');
        await h.pay(deposit.id, '1000.00', '2025-10-01');
        await h.pay(deposit.id, '900.00', '2026-09-30', 'REFUNDED');

        // Eli's portal already showed November when he moved out in October.
        const early = await h.lease(['Eli Early'], { status: 'ACTIVE', endDate: d('2027-03-31') });
        await h.charge(early.id, '1000.00', '2026-10-01');
        await h.pay(early.id, '1000.00', '2026-10-01');
        const ahead = await loadTenantPayView(h.organizationId, early.tenantId, now, client);
        expect(ahead?.amountDue).toMatchObject({ billingMonth: '2026-11', totalDueCents: 100_000 });
        await moveOutTenant(h.organizationId, early.tenantId, early.id, client, now);

        // Finn's lease was called off two weeks before it began.
        const never = await h.lease(['Finn Never'], {
          status: 'ACTIVE',
          startDate: d('2026-11-01'),
          endDate: d('2027-10-31'),
          eSignStatus: 'NOT_SENT',
        });
        await ensureLeaseSetupCharges(client, h.organizationId, never.id);
        expect(await client.charge.count({ where: { leaseId: never.id } })).toBeGreaterThan(0);
        await terminateLease(h.organizationId, never.id, client, now);

        const later = new Date('2026-12-05T15:00:00.000Z');
        const directory = organizationTenants(h.organizationId, client, later);
        expect((await directory.list()).rows.map((r) => [r.name, r.balanceCents])).toEqual([
          ['Dana Deposit', 0],
          ['Eli Early', 0],
          ['Finn Never', 0],
        ]);
        expect(await directory.stats()).toMatchObject({ outstandingCents: 0, pastOwedCents: 0 });
        for (const { tenantId } of [deposit, early, never])
          expect((await directory.detail(tenantId))?.balanceCents).toBe(0);
        const books = await loadPropertyLedger(
          h.organizationId,
          { propertyId: h.propertyId },
          later,
          client,
        );
        expect(books.endedBalanceCents).toBe(0);

        const eli = await loadTenantPayView(h.organizationId, early.tenantId, later, client);
        expect(eli).toMatchObject({ over: true, amountDue: { totalDueCents: 0 } });
        // Finn never lived there, so there is nothing to come back to.
        expect(await loadTenantPayView(h.organizationId, never.tenantId, later, client)).toBeNull();
        expect(await loadFormerHome(never.scope, later, client)).toBeNull();
      });
    });

    it('owes the last rent although a payment made twice was once given back', async () => {
      await rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const dora = await h.lease(['Dora Double'], {});
        await h.charge(dora.id, '900.00', '2025-10-01', 'DEPOSIT');
        const deposit = await h.pay(dora.id, '900.00', '2025-10-01');
        await h.pay(dora.id, '1000.00', '2026-03-05', 'REFUNDED');
        await h.charge(dora.id, '1000.00', '2026-09-01');
        const owes = async () =>
          (await organizationTenants(h.organizationId, client, now).detail(dora.tenantId))
            ?.balanceCents;
        expect(await owes()).toBe(100_000);
        // The deposit goes back as well, and changes nothing about the rent.
        await refundPayment(
          { organizationId: h.organizationId, paymentId: deposit.id, idempotencyKey: 'deposit' },
          { client, now: d('2026-10-02') },
        );
        expect(await owes()).toBe(100_000);
      });
    });

    it('moved out on the day they did, whatever had been planned', async () => {
      await rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        // Said they would leave in July, and stayed.
        const olga = await h.lease(['Olga Overstay'], {
          status: 'ACTIVE',
          eSignStatus: 'NOT_SENT',
          endDate: d('2027-03-31'),
          noticeGivenAt: d('2026-06-20'),
          moveOutDate: d('2026-07-31'),
        });
        await h.charge(olga.id, '1000.00', '2026-10-01');
        await moveOutTenant(h.organizationId, olga.tenantId, olga.id, client, now);
        expect(await client.lease.findUniqueOrThrow({ where: { id: olga.id } })).toMatchObject({
          status: 'ENDED',
          endDate: d('2026-10-20'),
          moveOutDate: d('2026-10-20'),
        });
        const { detail } = organizationTenants(h.organizationId, client, now);
        expect((await detail(olga.tenantId))?.balanceCents).toBe(100_000);
      });
    });

    it('moved in and out on the first day, but not when that is recorded before it', async () => {
      await rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const leave = async (name: string, firstDay: string) => {
          const { id, tenantId, scope } = await h.lease([name], {
            status: 'ACTIVE',
            startDate: d(firstDay),
            endDate: d('2027-10-31'),
          });
          await ensureLeaseSetupCharges(client, h.organizationId, id);
          await moveOutTenant(h.organizationId, tenantId, id, client, now);
          const { detail } = organizationTenants(h.organizationId, client, now);
          return {
            status: (await client.lease.findUniqueOrThrow({ where: { id } })).status,
            lived: (await loadFormerHome(scope, now, client)) !== null,
            owes: (await detail(tenantId))?.balanceCents,
          };
        };
        expect(await leave('Bo Brief', '2026-10-20')).toEqual({
          status: 'ENDED',
          lived: true,
          owes: 0,
        });
        expect(await leave('Nia Never', '2026-11-01')).toEqual({
          status: 'TERMINATED',
          lived: false,
          owes: 0,
        });
      });
    });

    it('stays in the months of the chart on Home, however the lease was ended', async () => {
      await rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const signed = { status: 'ACTIVE', endDate: d('2027-06-30') } as const;
        const august = new Date('2026-08-20T15:00:00.000Z');
        const moved = await h.lease(['Mona Moved'], signed);
        await h.pay(moved.id, '1000.00', '2026-08-02');
        await moveOutTenant(h.organizationId, moved.tenantId, moved.id, client, august);
        const ended = await h.lease(['Tess Terminated'], signed);
        await h.pay(ended.id, '1000.00', '2026-08-03');
        await terminateLease(h.organizationId, ended.id, client, august);
        // Paid in October what was open since August.
        await h.pay(ended.id, '300.00', '2026-10-05');
        await h.pay(ended.id, '55.00', '2026-10-06', 'FAILED');
        await h.pay(ended.id, '66.00', '2026-10-07', 'PENDING');
        // Called off before it began, with its deposit returned.
        const never = await h.lease(['Finn Never'], { ...signed, startDate: d('2026-09-15') });
        await h.pay(never.id, '900.00', '2026-08-10', 'REFUNDED');
        await terminateLease(h.organizationId, never.id, client, august);

        const months = await loadCollectionSeries(h.organizationId, now, 6, client);
        expect(
          months.map(({ key, dueCents, collectedCents }) => [key, dueCents, collectedCents]),
        ).toEqual([
          ['2026-05', 200_000, 0],
          ['2026-06', 200_000, 0],
          ['2026-07', 200_000, 0],
          ['2026-08', 200_000, 200_000],
          ['2026-09', 0, 0],
          ['2026-10', 0, 30_000],
        ]);
      });
    });

    it('is news on Home when they pay something afterwards', async () => {
      await rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const over = { status: 'ENDED', endDate: d('2026-03-31') } as const;
        for (const [name, latest] of [
          ['Tess Terminated', '2026-10-05'],
          ['Lou Longgone', '2026-04-05'],
        ]) {
          const { id } = await h.lease([name], over);
          await h.pay(id, '1000.00', '2026-03-02');
          await h.pay(id, '300.00', latest);
        }
        const { activity } = await loadDashboardData(h.organizationId, now, client, async () => []);
        expect(activity.map(({ title, description }) => [title, description])).toEqual([
          ['Tess Terminated paid rent', '$300'],
        ]);
      });
    });

    it('can see and pay what is left, and gets nothing new and nothing of the home', async () => {
      await rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const zoe = await h.lease(['Zoe Owing'], {});
        const other = await h.lease(['Someone Else'], {});
        await h.charge(zoe.id, '1000.00', '2026-09-01');
        await h.charge(other.id, '1000.00', '2026-09-01');
        const photo = await client.document.create({
          data: {
            organizationId: h.organizationId,
            unitId: zoe.unitId,
            kind: 'PHOTO',
            name: 'new-tenant.jpg',
            storageKey: `photo-${zoe.id}`,
            mimeType: 'image/jpeg',
            sizeBytes: 3,
          },
        });

        expect(await loadTenantHome(zoe.scope, now, client)).toBeNull();
        expect(await findTenantLeaseForPortal(zoe.scope, { client, now })).toBeNull();
        const home = await loadFormerHome(zoe.scope, now, client);
        expect(home).toMatchObject({
          leaseId: zoe.id,
          premises: 'Maple Court · Unit 1',
          pay: {
            leaseId: zoe.id,
            over: true,
            amountDue: { totalDueCents: 100_000 },
          },
        });
        const papers = await loadTenantLease(zoe.scope, {
          client,
          now,
          files: { list: async () => [] },
        });
        expect(papers).toMatchObject({ leaseId: zoe.id, over: true, photos: [], notice: null });
        await expect(
          readTenantUnitPhoto(
            zoe.scope,
            photo.id,
            { get: async () => ({ body: new Uint8Array(3) }) } as never,
            client,
          ),
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });

        const provider = new MockPaymentsProvider();
        const paying = (leaseId: string, amountCents: number) =>
          payRent(
            {
              organizationId: h.organizationId,
              tenantId: zoe.tenantId,
              leaseId,
              amountCents,
              method: 'card',
              providerToken: 'tok_mock_card_4242',
            },
            { client, provider, now },
          );
        await expect(paying(other.id, 100_000)).rejects.toThrow('Lease not found');
        await expect(paying(zoe.id, 100_001)).rejects.toThrow();
        expect(await paying(zoe.id, 100_000)).toMatchObject({ status: 'SUCCEEDED' });
        // Sent twice, it is taken once.
        expect(await paying(zoe.id, 100_000)).toMatchObject({ duplicate: true });

        const after = await loadTenantPayView(h.organizationId, zoe.tenantId, now, client);
        expect(after).toMatchObject({ over: true, amountDue: { totalDueCents: 0 } });
        expect(after?.receipts).toHaveLength(1);
        // No next month is made up on a lease that is over.
        expect(await client.charge.count({ where: { leaseId: zoe.id } })).toBe(1);
      });
    });

    it('pays the rent of the home they live in before what is left of the last one', async () => {
      await rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const nora = await h.lease(['Nora Now'], { status: 'ACTIVE', endDate: d('2027-09-30') });
        const old = await h.lease([], {});
        await client.leaseTenant.create({
          data: { organizationId: h.organizationId, leaseId: old.id, tenantId: nora.tenantId },
        });
        await h.charge(old.id, '70.00', '2026-09-01');
        await h.charge(nora.id, '1000.00', '2026-10-01');

        const view = () => loadTenantPayView(h.organizationId, nora.tenantId, now, client);
        const first = (await view())!;
        expect(first).toMatchObject({
          leaseId: nora.id,
          over: false,
          amountDue: { totalDueCents: 100_000 },
          alsoDueCents: 7_000,
        });

        // With the rent paid the old balance is next, and not next month's rent.
        await h.pay(nora.id, '1000.00', '2026-10-02');
        expect(await view()).toMatchObject({
          leaseId: old.id,
          over: true,
          amountDue: { totalDueCents: 7_000 },
        });

        await h.pay(old.id, '70.00', '2026-10-03');
        expect(await view()).toMatchObject({
          leaseId: nora.id,
          over: false,
          amountDue: { billingMonth: '2026-11', totalDueCents: 100_000 },
        });
      });
    });
  },
);
