import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { PrismaClient, type Prisma } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { loadCollectionSeries, loadDashboardData } from '@/lib/dashboard/queries';
import { applyLateFee, ensureRentCharges } from '@/lib/ledger';
import { chargeFrom } from '@/lib/leases/monthly';
import {
  activateLease,
  createLease,
  terminateLease,
  updateLeaseTerms,
  type Terms,
} from '@/lib/leases/service';
import { loadTenantPayView } from '@/lib/tenant-pay';
import { loadTenantLease } from '@/lib/tenant-portal';
import { organizationTenants } from '@/lib/tenants/queries';
import { moveOutTenant } from '@/lib/tenants/service';
import { rolledBack } from './rolled-back';

const d = (day: string) => new Date(`${day}T00:00:00.000Z`);
const now = new Date('2026-12-22T15:00:00.000Z');

/** What the ledger is for: a lease that goes on is charged until they leave or another one begins. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'a lease that goes on from month to month (PostgreSQL)',
  () => {
    const prisma = new PrismaClient();
    afterAll(() => prisma.$disconnect());

    async function landlord(client: PrismaClient) {
      const organizationId = `monthly-${randomUUID()}`;
      await client.organization.create({ data: { id: organizationId, name: 'Monthly' } });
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
      const home = async () =>
        (
          await client.unit.create({
            data: {
              organizationId,
              propertyId: property.id,
              number: randomUUID().slice(0, 6),
              status: 'OCCUPIED',
            },
          })
        ).id;
      const tenant = async (name = 'Alex Rivera') =>
        (await client.tenant.create({ data: { organizationId, name } })).id;
      /** One year at $1,850 that was over at the end of August, and goes on. */
      const lease = async (
        data: Partial<Prisma.LeaseUncheckedCreateInput> & { tenantId?: string } = {},
      ) => {
        const { tenantId = await tenant(), ...over } = data;
        const unitId = over.unitId ?? (await home());
        const row = await client.lease.create({
          data: {
            organizationId,
            startDate: d('2025-09-01'),
            endDate: d('2026-08-31'),
            term: 'FIXED_THEN_MONTHLY',
            monthlyRent: '1850.00',
            deposit: '0',
            lateFee: '75.00',
            graceDays: 5,
            status: 'ACTIVE',
            eSignStatus: 'SIGNED',
            ...over,
            unitId,
          },
        });
        await client.leaseTenant.create({
          data: { organizationId, leaseId: row.id, tenantId, isPrimary: true },
        });
        return { id: row.id, unitId, tenantId };
      };
      const pay = (leaseId: string, amount: string, at: string, status = 'SUCCEEDED') =>
        client.payment.create({
          data: {
            organizationId,
            leaseId,
            amount,
            status: status as 'SUCCEEDED' | 'PENDING',
            paidAt: d(at),
            createdAt: d(at),
          },
        });
      const rent = async (leaseId: string) =>
        (
          await client.charge.findMany({
            where: { leaseId, kind: 'RENT' },
            orderBy: { dueDate: 'asc' },
          })
        ).map(({ dueDate }) => dueDate.toISOString().slice(0, 10));
      const post = (at = now) => ensureRentCharges(organizationId, at, client);
      return { organizationId, home, tenant, lease, pay, rent, post };
    }

    it('is charged every month, once, until the day somebody moves out', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const on = await h.lease();
        await h.pay(on.id, '1850.00', '2026-08-02');
        const stopped = await h.lease({ term: 'FIXED' });
        await h.pay(stopped.id, '1850.00', '2026-08-02');
        await h.post();
        await h.post();
        expect(await h.rent(on.id)).toEqual([
          '2026-08-01',
          '2026-09-01',
          '2026-10-01',
          '2026-11-01',
          '2026-12-01',
        ]);
        expect(await h.rent(stopped.id)).toEqual(['2026-08-01']);

        // They are asked for it, and a planned move-out ends that.
        const asked = async (at: Date) => {
          const view = await loadTenantPayView(h.organizationId, on.tenantId, at, client);
          return [
            view!.amountDue.dueDate?.toISOString().slice(0, 10) ?? null,
            view!.amountDue.totalDueCents,
          ];
        };
        await h.pay(on.id, '7400.00', '2026-12-10');
        expect(await asked(now)).toEqual(['2027-01-01', 185_000]);
        await client.charge.deleteMany({ where: { leaseId: on.id, dueDate: d('2027-01-01') } });
        await client.lease.update({
          where: { id: on.id },
          data: { moveOutDate: d('2026-12-31') },
        });
        expect(await asked(now)).toEqual([null, 0]);
        await h.post(new Date('2027-02-10T15:00:00Z'));
        expect((await h.rent(on.id)).at(-1)).toBe('2026-12-01');
      }));

    it('says that to the tenant and in the list of tenants', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const on = await h.lease();
        const scope = {
          role: 'TENANT' as const,
          organizationId: h.organizationId,
          tenantId: on.tenantId,
          subjectId: 'user',
        };
        const files = { list: async () => [] } as never;
        const view = await loadTenantLease(scope, { client, now, files });
        expect(view?.term).toEqual({
          start: d('2025-09-01'),
          end: d('2026-08-31'),
          monthly: d('2026-09-01'),
        });
        const directory = organizationTenants(h.organizationId, client, now);
        const { rows } = await directory.list({});
        expect(rows[0].lease).toMatchObject({ id: on.id, monthly: true });
        expect(await directory.stats()).toMatchObject({ activeTenants: 1, endingSoon: 0 });
      }));

    it('ends on the day they left, when that is told later', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const on = await h.lease();
        await h.pay(on.id, '1850.00', '2026-08-02');
        await h.post();
        const out = (left: string) =>
          moveOutTenant(h.organizationId, on.tenantId, on.id, client, now, d(left));
        await expect(out('2026-12-23')).rejects.toThrow('Choose today or an earlier day.');
        await expect(out('2025-08-31')).rejects.toThrow('This is before the lease started.');
        await out('2026-10-12');
        expect(await client.lease.findUniqueOrThrow({ where: { id: on.id } })).toMatchObject({
          status: 'ENDED',
          endDate: d('2026-08-31'),
          moveOutDate: d('2026-10-12'),
        });
        // August is paid. September and October are owed, November and December are not.
        const page = await organizationTenants(h.organizationId, client, now).detail(on.tenantId);
        expect(page).toMatchObject({ status: 'PAST', balanceCents: 370_000 });

        const other = await h.lease({ term: 'FIXED', eSignStatus: 'NOT_SENT' });
        const end = (left?: Date) => terminateLease(h.organizationId, other.id, client, now, left);
        await expect(end(d('2026-12-23'))).rejects.toMatchObject({ field: 'left' });
        // It stopped with its end date, and nothing else was said.
        await end();
        expect(await client.lease.findUniqueOrThrow({ where: { id: other.id } })).toMatchObject({
          status: 'TERMINATED',
          moveOutDate: d('2026-08-31'),
        });
      }));

    const terms = (startDate: string, endDate: string): Terms => ({
      startDate: d(startDate),
      endDate: d(endDate),
      monthlyRent: '1950.00',
      deposit: '0.00',
      lateFee: '75.00',
      graceDays: 5,
    });

    it('gives its home to the next lease, and the rent from then on with it', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const on = await h.lease();
        await h.pay(on.id, '3700.00', '2026-10-02');
        await h.post();
        await applyLateFee(
          { organizationId: h.organizationId, leaseId: on.id, month: '2026-12', asOf: now },
          client,
        );
        const next = await createLease(
          h.organizationId,
          on.unitId,
          on.tenantId,
          terms('2026-12-01', '2027-11-30'),
          'ACTIVE',
          client,
        );
        await h.post();
        // December is the new lease's now, with the late fee gone. October and November are paid.
        expect(await h.rent(on.id)).toEqual(['2026-10-01', '2026-11-01']);
        expect(await h.rent(next.id)).toEqual(['2026-12-01']);
        expect(await client.charge.count({ where: { kind: 'LATE_FEE', leaseId: on.id } })).toBe(0);
        await h.post(new Date('2027-01-05T15:00:00Z'));
        expect(await h.rent(on.id)).toHaveLength(2);
        expect(await h.rent(next.id)).toEqual(['2026-12-01', '2027-01-01']);
      }));

    it('keeps the rent that is paid, so the next lease has to start after it', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const on = await h.lease();
        await h.pay(on.id, '5550.00', '2026-10-02');
        await h.post();
        const start = async (startDate: string, endDate = '2027-11-30') => {
          const draft = await createLease(
            h.organizationId,
            on.unitId,
            on.tenantId,
            terms(startDate, endDate),
            'DRAFT',
            client,
          );
          return { ...draft, done: () => activateLease(h.organizationId, draft.id, client) };
        };
        const early = await start('2026-12-01');
        await expect(early.done()).rejects.toMatchObject({
          field: 'startDate',
          message: 'Rent for Dec 2026 is paid on the current lease. Start on Jan 1, 2027 or later.',
        });
        expect(await h.rent(on.id)).toHaveLength(3);
        const fine = await start('2027-01-01', '2027-12-31');
        await fine.done();
        await h.post(new Date('2027-01-05T15:00:00Z'));
        expect(await h.rent(on.id)).toEqual(['2026-10-01', '2026-11-01', '2026-12-01']);
        expect(await h.rent(fine.id)).toEqual(['2027-01-01']);

        // January is paid on the new lease, which can't begin after it then.
        await h.pay(fine.id, '1950.00', '2027-01-03');
        const move = (startDate: string) =>
          updateLeaseTerms(h.organizationId, fine.id, terms(startDate, '2027-12-31'), client);
        await expect(move('2027-02-01')).rejects.toMatchObject({
          message: 'Rent for Jan 2027 is paid on this lease. Start on Jan 1, 2027 or earlier.',
        });
      }));

    it('goes on although a lease was entered on its home by mistake', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const { unitId } = await h.lease({
          status: 'TERMINATED',
          startDate: d('2026-03-01'),
          endDate: d('2027-02-28'),
          moveOutDate: d('2026-03-10'),
        });
        const on = await h.lease({ unitId });
        await h.post();
        expect(await h.rent(on.id)).toEqual(['2026-12-01']);
        const months = await loadCollectionSeries(h.organizationId, now, 4, client);
        expect(months.map(({ dueCents }) => dueCents)).toEqual([
          185_000, 185_000, 185_000, 185_000,
        ]);
      }));

    it('is kept after its end date from the month a manager chooses', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const stopped = await h.lease({ term: 'FIXED' });
        await h.pay(stopped.id, '1850.00', '2026-08-02');
        await h.post();
        const from = (month: string) =>
          chargeFrom(h.organizationId, stopped.id, month, 'Jordan Mills', { client, now });
        // Neither a month of the term, nor one that is further ahead than the next.
        await expect(from('2026-08')).rejects.toThrow('This has changed. Reload the page.');
        await expect(from('2027-02')).rejects.toThrow('This has changed. Reload the page.');
        await from('2026-12');
        expect(await h.rent(stopped.id)).toEqual(['2026-08-01', '2026-12-01']);
        const saved = () =>
          client.lease.findUniqueOrThrow({
            where: { id: stopped.id },
            include: { events: { orderBy: { createdAt: 'asc' } } },
          });
        expect(await saved()).toMatchObject({
          term: 'FIXED_THEN_MONTHLY',
          monthlyFrom: d('2026-12-01'),
          endDate: d('2026-08-31'),
          eSignStatus: 'SIGNED',
        });
        await h.post(new Date('2027-01-05T15:00:00Z'));
        expect(await h.rent(stopped.id)).toEqual(['2026-08-01', '2026-12-01', '2027-01-01']);

        // The months in between can still be added, up to where rent started again.
        await from('2026-10');
        expect(await h.rent(stopped.id)).toEqual([
          '2026-08-01',
          '2026-10-01',
          '2026-11-01',
          '2026-12-01',
          '2027-01-01',
        ]);
        await expect(from('2026-10')).rejects.toThrow('This has changed.');
        const { events, monthlyFrom } = await saved();
        expect(monthlyFrom).toEqual(d('2026-10-01'));
        expect(events.map(({ message }) => message)).toEqual([
          'Kept month to month, rent from Dec 2026',
          'Rent added for Oct 2026 – Nov 2026',
        ]);

        // Rent from the next month on adds nothing today.
        const later = await h.lease({ term: 'FIXED' });
        await chargeFrom(h.organizationId, later.id, '2027-01', 'Jordan Mills', { client, now });
        await h.post();
        expect(await h.rent(later.id)).toEqual([]);
        await h.post(new Date('2027-01-05T15:00:00Z'));
        expect(await h.rent(later.id)).toEqual(['2027-01-01']);
      }));

    it('has the same months on Home as in its rules, whatever became of it', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        // The same leases every time, of all kinds.
        let seed = 7;
        const pick = (count: number) => (seed = (seed * 16807) % 2147483647) % count;
        const day = (from: Date, days: number) => new Date(from.getTime() + days * 86_400_000);
        const tenantId = await h.tenant();
        for (let home = 0; home < 120; home += 1) {
          const unitId = await h.home();
          let start = day(d('2025-06-01'), pick(200));
          let taken = d('2025-06-01');
          for (let index = 0; index < 3; index += 1) {
            const status = (['ACTIVE', 'ENDED', 'TERMINATED'] as const)[pick(3)];
            // Only active leases keep out of each other's way. The others can be a mistake.
            if (status === 'ACTIVE' && start <= taken) start = day(taken, 1 + pick(60));
            const end = day(start, 20 + pick(200));
            if (status === 'ACTIVE') taken = end;
            const term = (['FIXED', 'FIXED_THEN_MONTHLY', 'MONTHLY'] as const)[pick(3)];
            await h.lease({
              tenantId,
              unitId,
              startDate: start,
              endDate: end,
              status,
              term,
              monthlyRent: String(100 + pick(900)),
              // Also on the first day or before it, which calls a lease off.
              moveOutDate: [null, day(start, pick(300)), start, day(start, -3)][pick(4)],
              monthlyFrom: term !== 'FIXED' && pick(2) ? day(end, 1 + pick(90)) : null,
            });
            start = pick(3) ? day(end, 1 + pick(100)) : day(start, pick(150));
          }
        }
        const series = await loadCollectionSeries(h.organizationId, now, 6, client);
        const home = await loadDashboardData(h.organizationId, now, client, async () => []);
        expect(series).toEqual(home.collection);
        expect(new Set(series.map(({ dueCents }) => dueCents)).size).toBeGreaterThan(3);
      }));
  },
);

/** What the change does to the leases there are: none is billed for a month that has gone by. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'the leases from before month to month was kept with them (PostgreSQL)',
  () => {
    const prisma = new PrismaClient();
    afterAll(() => prisma.$disconnect());

    const today = new Date();
    /** The first day of the month so many months from this one, and days after it. */
    const month = (months: number, days = 0) =>
      new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + months, 1 + days));

    it('go on from this month, or from when somebody has paid for more', async () => {
      const file = 'prisma/migrations/20261223000000_month_to_month_rent/migration.sql';
      const updates = readFileSync(file, 'utf8')
        .replace(/^--.*$/gm, '')
        .split(/;\s*$/m)
        .map((statement) => statement.trim())
        .filter((statement) => /^(UPDATE|WITH)/.test(statement));
      expect(updates).toHaveLength(3);
      const undo = new Error('undo');
      await prisma
        .$transaction(async (tx) => {
          // Tables of the same names, for this transaction alone.
          for (const name of ['Lease', 'LeaseDraft', 'Charge', 'Payment'])
            await tx.$executeRawUnsafe(
              `CREATE TEMP TABLE "${name}" ON COMMIT DROP AS SELECT * FROM "${name}" WHERE false`,
            );
          type Old = {
            status?: string;
            unit?: string;
            start?: Date;
            end: Date;
            out?: Date;
            draft?: unknown;
            wizard?: unknown;
            charged?: [string, Date][];
            paid?: [string, Date, string?][];
          };
          const add = async (id: string, old: Old) => {
            const { status = 'ACTIVE', unit = id, start = month(-15), end, out = null } = old;
            const snapshot = old.wizard ? JSON.stringify({ wizard: old.wizard }) : null;
            await tx.$executeRaw`
              INSERT INTO "Lease" (id, "unitId", status, "startDate", "endDate", "moveOutDate",
                                   term, "termsSnapshot")
              VALUES (${id}, ${unit}, ${status}::"LeaseStatus", ${start}::date, ${end}::date,
                      ${out}::date, 'FIXED', ${snapshot}::jsonb)`;
            if (old.draft)
              await tx.$executeRaw`
                INSERT INTO "LeaseDraft" ("leaseId", data)
                VALUES (${id}, ${JSON.stringify({ draft: old.draft })}::jsonb)`;
            for (const [amount] of old.charged ?? [])
              await tx.$executeRaw`
                INSERT INTO "Charge" ("leaseId", amount) VALUES (${id}, ${amount}::numeric)`;
            for (const [amount, at, state = 'SUCCEEDED'] of old.paid ?? [])
              await tx.$executeRaw`
                INSERT INTO "Payment" (id, "leaseId", amount, status, "paidAt", "createdAt")
                VALUES (${randomUUID()}, ${id}, ${amount}::numeric, ${state}::"PaymentStatus",
                        ${at}, ${at})`;
          };
          const goes = { endOption: 'custom', options: ['late-fee', 'auto-renew'] };
          const open = { endOption: 'month-to-month', options: [] };
          const over = month(-4, -1);
          await add('stops', { end: over, draft: { endOption: 'full-year', options: [] } });
          await add('nothing known', { end: over });
          await add('open', { end: month(-14, -1), draft: open });
          await add('open, old', { end: month(-14, -1), wizard: { leaseType: 'month-to-month' } });
          await add('goes', { end: over, draft: goes });
          await add('in its term', { end: month(3, -1), draft: goes });
          await add('over last month', { end: month(0, -1), draft: goes });
          const both: [string, Date][] = [
            ['1000', month(-6)],
            ['1000', month(-5)],
          ];
          await add('paid on', {
            end: over,
            draft: goes,
            charged: both,
            paid: [
              ['1000', month(-6, 1)],
              ['1000', month(-5, 1)],
              ['1000', month(-2, 3)],
              ['1000', month(-1, 3)],
            ],
          });
          // What came in after the end was for the months before it, or never arrived.
          await add('paid late', {
            end: over,
            draft: goes,
            charged: both,
            paid: [
              ['1000', month(-6, 1)],
              ['1000', month(-3, 1)],
              ['1000', month(-2, 1), 'FAILED'],
            ],
          });
          await add('left', { status: 'ENDED', end: over, out: month(-2, 9), draft: goes });
          await add('left early', { status: 'ENDED', end: over, out: month(-6, 9), draft: goes });
          await add('renewed', { status: 'ENDED', unit: 'shared', end: over, draft: goes });
          await add('renewal', {
            status: 'TERMINATED',
            unit: 'shared',
            start: month(-2),
            end: month(9, -1),
            out: month(-1, 4),
            draft: goes,
          });
          // A renewal that was called off before it began, and the one that came instead.
          for (const [id, start, status] of [
            ['called off', month(-3), 'TERMINATED'],
            ['instead', month(-1), 'ACTIVE'],
          ] as const)
            await add(id, {
              status,
              unit: 'again',
              start,
              end: month(9, -1),
              ...(status === 'TERMINATED' ? { out: start } : {}),
            });
          await add('renewed later', { status: 'ENDED', unit: 'again', end: over, draft: goes });
          await add('left, stopped', { status: 'ENDED', end: over, out: month(-2, 9) });

          for (const statement of updates) await tx.$executeRawUnsafe(statement);
          const rows = await tx.$queryRaw<{ id: string; term: string; from: Date | null }[]>`
            SELECT id, term::text, "monthlyFrom" AS "from" FROM "Lease"`;
          expect(Object.fromEntries(rows.map(({ id, term, from }) => [id, [term, from]]))).toEqual({
            stops: ['FIXED', null],
            'nothing known': ['FIXED', null],
            open: ['MONTHLY', month(0)],
            'open, old': ['MONTHLY', month(0)],
            goes: ['FIXED_THEN_MONTHLY', month(0)],
            'in its term': ['FIXED_THEN_MONTHLY', null],
            // This month is the first after the end, so it goes on as it should.
            'over last month': ['FIXED_THEN_MONTHLY', null],
            'paid on': ['FIXED_THEN_MONTHLY', month(-2)],
            'paid late': ['FIXED_THEN_MONTHLY', month(0)],
            // Nobody was charged after the end date, and nobody is now.
            left: ['FIXED_THEN_MONTHLY', month(-2, 10)],
            'left early': ['FIXED_THEN_MONTHLY', null],
            renewed: ['FIXED_THEN_MONTHLY', month(-2)],
            renewal: ['FIXED_THEN_MONTHLY', null],
            'called off': ['FIXED', null],
            instead: ['FIXED', null],
            'renewed later': ['FIXED_THEN_MONTHLY', month(-1)],
            'left, stopped': ['FIXED', null],
          });
          throw undo;
        })
        .catch((error: unknown) => {
          if (error !== undo) throw error;
        });
    });
  },
);
