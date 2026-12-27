import { readFileSync } from 'node:fs';
import type { PrismaClient, Prisma } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';
import { connect } from '@/lib/db/connect';
import { renewalDraft } from '@/lib/lease-create/start';
import { applyLateFee } from '@/lib/ledger';
import { recordNotice } from '@/lib/leases/events';
import { chargeFrom } from '@/lib/leases/monthly';
import { createLease, terminateLease, type Terms } from '@/lib/leases/service';
import { updateLeaseTerms } from '@/lib/leases/terms';
import { moveOutTenant } from '@/lib/tenants/service';
import { createLandlord, d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

const now = new Date('2027-01-05T15:00:00.000Z');
const later = new Date('2027-02-05T15:00:00.000Z');
const iso = (date: Date) => date.toISOString().slice(0, 10);

/** Rent for a month is one month's rent, also when a lease begins or ends partway through it. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')(
  'a lease that ends in the middle of a month (PostgreSQL)',
  () => {
    const prisma = connect();
    afterAll(() => prisma.$disconnect());

    type Lease = Partial<Prisma.LeaseUncheckedCreateInput>;
    /** One year at $1,500 through January 15. */
    const year = {
      startDate: d('2026-01-16'),
      endDate: d('2027-01-15'),
      monthlyRent: '1500.00',
      term: 'FIXED' as const,
    };
    const onward = { term: 'FIXED_THEN_MONTHLY' as const };
    const terms = (startDate: string, change: Partial<Terms> = {}): Terms => ({
      startDate: d(startDate),
      endDate: d('2028-01-15'),
      monthlyRent: '1500.00',
      deposit: '0.00',
      lateFee: '75.00',
      graceDays: 0,
      ...change,
    });
    const JANUARY = ['2027-01-01', null, 1500];
    const FIRST_HALF = ['2027-01-01', '2027-01-15', 725.81];
    const SECOND_HALF = ['2027-01-16', null, 774.19];
    const FEBRUARY = ['2027-02-01', null, 1500];

    async function landlord(client: PrismaClient) {
      const h = await createLandlord(client, now);
      const lease = async (change: Lease = {}) => {
        const row = await h.lease({ ...year, eSignStatus: 'NOT_SENT', graceDays: 0, ...change });
        /** The lease that comes after it, for the same tenant unless it says otherwise. */
        const next = async (start: string, change: Partial<Terms> = {}, tenantId = row.tenantId) =>
          (
            await createLease(
              h.organizationId,
              row.unitId,
              tenantId,
              terms(start, change),
              'ACTIVE',
              client,
            )
          ).id;
        return { ...row, next };
      };
      /** What a lease was charged for rent: since when, until when if that isn't the whole month, and how much. */
      const rent = async (leaseId: string) =>
        (
          await client.charge.findMany({
            where: { leaseId, kind: 'RENT' },
            orderBy: { dueDate: 'asc' },
          })
        ).map(({ dueDate, coversThrough, amount }) => [
          iso(dueDate),
          coversThrough && iso(coversThrough),
          Number(amount),
        ]);
      return { ...h, lease, rent };
    }

    it('shares it with the renewal, whichever of the two is entered first', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        for (const term of ['FIXED', 'FIXED_THEN_MONTHLY'] as const)
          for (const prorateLastMonth of [true, false])
            for (const charged of [true, false]) {
              const about = `${term} ${prorateLastMonth} ${charged}`;
              const lease = await h.lease({ term, prorateLastMonth });
              if (charged) await h.post();
              const alone = term === 'FIXED' && prorateLastMonth ? FIRST_HALF : JANUARY;
              expect(await h.rent(lease.id), about).toEqual(charged ? [alone] : []);
              const next = await lease.next('2027-01-16');
              await h.post();
              expect(await h.rent(lease.id), about).toEqual([FIRST_HALF]);
              expect(await h.rent(next), about).toEqual([SECOND_HALF]);
              await h.post(later);
              expect(await h.rent(lease.id), about).toEqual([FIRST_HALF]);
              expect(await h.rent(next), about).toEqual([SECOND_HALF, FEBRUARY]);
            }
      }));

    it('stays on the lease it was paid on, and the renewal is first due after it', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const lease = await h.lease(onward);
        await h.pay(lease.id, '1500.00', '2027-01-02');
        await h.post();
        await expect(lease.next('2027-01-16')).rejects.toMatchObject({
          field: 'startDate',
          message:
            'Rent for Jan 2027 is paid on the current lease. Start on Feb 1, 2027 or later, or turn off Prorate first month.',
        });
        const next = await lease.next('2027-01-16', { prorateFirstMonth: false });
        await h.post();
        expect([await h.rent(lease.id), await h.rent(next)]).toEqual([[JANUARY], []]);
        await h.post(later);
        expect([await h.rent(lease.id), await h.rent(next)]).toEqual([[JANUARY], [FEBRUARY]]);

        // A month further ahead is paid as well: then only a later start helps.
        const ahead = await h.lease(onward);
        await h.pay(ahead.id, '3000.00', '2027-01-02');
        await h.post(later);
        await expect(ahead.next('2027-01-16')).rejects.toMatchObject({
          message: 'Rent for Feb 2027 is paid on the current lease. Start on Mar 1, 2027 or later.',
        });
      }));

    it('is paid in part: what is paid stays, and it is asked for once', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const some = await h.lease(onward);
        await h.pay(some.id, '500.00', '2027-01-02');
        await h.post();
        await some.next('2027-01-16');
        expect(await h.rent(some.id)).toEqual([FIRST_HALF]);
        // More than the days that are left is money for the days after them.
        const most = await h.lease(onward);
        await h.pay(most.id, '900.00', '2027-01-02', 'PENDING');
        await h.post();
        await expect(most.next('2027-01-16')).rejects.toThrow('Rent for Jan 2027 is paid');
        expect(await h.rent(most.id)).toEqual([JANUARY]);
      }));

    it('is suggested with the renewal: free first days only where they are paid already', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const suggested = async (change: Lease, paid?: string, at = now) => {
          const lease = await h.lease({ endDate: d('2037-01-15'), ...change });
          if (paid) await h.pay(lease.id, paid, '2037-01-02');
          await h.post(at);
          const draft = await renewalDraft(h.organizationId, lease.id, client);
          return [draft!.startDate, draft!.prorateFirstMonth, draft!.prorateLastMonth];
        };
        const at = new Date('2037-01-05T15:00:00.000Z');
        expect(await suggested(onward, '1500.00', at)).toEqual(['2037-01-16', false, true]);
        expect(await suggested(onward, undefined, at)).toEqual(['2037-01-16', true, true]);
        // By the day from the start, so there is nothing too much.
        expect(await suggested({}, '725.81', at)).toEqual(['2037-01-16', true, true]);
        expect(await suggested({ prorateLastMonth: false }, '1500.00', at)).toEqual([
          '2037-01-16',
          false,
          false,
        ]);
        // Turning it off doesn't help while February is paid too.
        const february = new Date('2037-02-05T15:00:00.000Z');
        expect(await suggested(onward, '3000.00', february)).toEqual(['2037-01-16', true, true]);
      }));

    it('is charged to each by their own terms when somebody else moves in', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const sam = await h.tenant('Sam Chen');
        for (const [change, expected] of [
          [{}, FIRST_HALF],
          [{ prorateLastMonth: false }, JANUARY],
          [onward, FIRST_HALF],
          [{ ...onward, prorateLastMonth: false }, JANUARY],
        ] as const)
          for (const charged of [true, false]) {
            const lease = await h.lease(change);
            if (charged) await h.post();
            const next = await lease.next('2027-01-16', {}, sam);
            await h.post();
            expect(await h.rent(lease.id)).toEqual([expected]);
            expect(await h.rent(next)).toEqual([SECOND_HALF]);
          }
        // Paid is paid: what is too much for them is not the next tenant's rent.
        const lease = await h.lease(onward);
        await h.pay(lease.id, '1500.00', '2027-01-02');
        await h.post();
        const next = await lease.next('2027-01-16', {}, sam);
        expect(await h.rent(lease.id)).toEqual([JANUARY]);
        expect(await h.rent(next)).toEqual([SECOND_HALF]);
      }));

    it('keeps its late fee when it is cut, and loses it when it goes', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const late = async (start: string) => {
          const lease = await h.lease(onward);
          await h.post();
          const { organizationId } = h;
          await applyLateFee(
            { organizationId, leaseId: lease.id, month: '2027-01', asOf: now },
            client,
          );
          await lease.next(start);
          const where = { leaseId: lease.id, kind: 'LATE_FEE' as const };
          return [await h.rent(lease.id), await client.charge.count({ where })];
        };
        expect(await late('2027-01-16')).toEqual([[FIRST_HALF], 1]);
        // None of January is left for a lease that is taken over with its first day.
        const over = await h.lease({ ...onward, endDate: d('2026-12-31') });
        await h.post();
        const fee = { organizationId: h.organizationId, leaseId: over.id, month: '2027-01' };
        await applyLateFee({ ...fee, asOf: now }, client);
        await over.next('2027-01-01');
        expect(await client.charge.count({ where: { leaseId: over.id } })).toBe(0);
      }));

    it('follows the start of the renewal when that is moved', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const lease = await h.lease({ ...onward, endDate: d('2026-12-31') });
        await h.post();
        const next = await lease.next('2027-01-16');
        const move = (start: string) =>
          updateLeaseTerms(h.organizationId, next, terms(start), client, now);
        const both = async () => [await h.rent(lease.id), await h.rent(next)];
        const total = async () =>
          (await both()).flat().reduce((sum, [, , amount]) => sum + Number(amount), 0);
        expect(await both()).toEqual([[FIRST_HALF], [SECOND_HALF]]);

        await move('2027-01-10');
        await h.post();
        expect(await both()).toEqual([
          [['2027-01-01', '2027-01-09', 435.48]],
          [['2027-01-10', '2027-01-15', 290.33], SECOND_HALF],
        ]);
        expect(await total()).toBeCloseTo(1500, 2);

        await move('2027-01-20');
        await h.post(new Date('2027-01-12T15:00:00.000Z'));
        expect(await both()).toEqual([
          [
            ['2027-01-01', '2027-01-09', 435.48],
            ['2027-01-10', '2027-01-19', 483.87],
          ],
          [['2027-01-20', null, 580.65]],
        ]);
        expect(await total()).toBeCloseTo(1500, 2);

        // Its first days are paid, so it can't start after them, and what the other one is paid for stays.
        await h.pay(next, '580.65', '2027-01-20');
        await expect(move('2027-01-25')).rejects.toMatchObject({
          message: 'Rent for Jan 2027 is paid on this lease. Start on Jan 20, 2027 or earlier.',
        });
        await h.pay(lease.id, '919.35', '2027-01-20');
        await expect(move('2027-01-12')).rejects.toMatchObject({
          message:
            'Rent for Jan 2027 is paid on the current lease. Start on Jan 20, 2027 or later.',
        });
      }));

    it('ends with a planned move-out, and comes back once when that changes', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const lease = await h.lease({ ...onward, endDate: d('2026-10-31') });
        const leaving = async (day: string | null, at = now) => {
          await recordNotice(
            h.organizationId,
            lease.id,
            { noticeGivenAt: d('2026-12-20'), moveOutDate: day ? d(day) : null },
            'Jordan Mills',
            client,
          );
          await h.post(at);
          return h.rent(lease.id);
        };
        await h.post();
        expect(await h.rent(lease.id)).toEqual([JANUARY]);
        const twenty = ['2027-01-01', '2027-01-20', 967.74];
        expect(await leaving('2027-01-20')).toEqual([twenty]);
        expect(await leaving('2027-01-25')).toEqual([['2027-01-01', '2027-01-25', 1209.68]]);
        expect(await leaving(null)).toEqual([JANUARY]);
        expect(await leaving('2027-01-20')).toEqual([twenty]);
        expect(await leaving(null, later)).toEqual([JANUARY, FEBRUARY]);
        // A term that runs on is owed to its end, whatever is planned.
        const term = await h.lease();
        await recordNotice(
          h.organizationId,
          term.id,
          { noticeGivenAt: d('2026-12-20'), moveOutDate: d('2027-01-10') },
          'Jordan Mills',
          client,
        );
        await h.post();
        expect(await h.rent(term.id)).toEqual([FIRST_HALF]);
      }));

    it('is cut to the days they lived there when it is closed', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const today = new Date('2027-01-25T15:00:00.000Z');
        const closed = async (change: Lease, left: string, paid?: string) => {
          const lease = await h.lease({ ...onward, endDate: d('2026-10-31'), ...change });
          if (paid) await h.pay(lease.id, paid, '2027-01-02');
          await h.post(today);
          await moveOutTenant(h.organizationId, lease.tenantId, lease.id, client, today, d(left));
          return h.rent(lease.id);
        };
        const twenty = ['2027-01-01', '2027-01-20', 967.74];
        expect(await closed({}, '2027-01-20')).toEqual([twenty]);
        expect(await closed({ prorateLastMonth: false }, '2027-01-20')).toEqual([JANUARY]);
        expect(await closed({}, '2027-01-20', '1500.00')).toEqual([JANUARY]);
        expect(await closed({}, '2027-01-20', '1200.00')).toEqual([
          ['2027-01-01', '2027-01-20', 1200],
        ]);
        // They left before the end date, so all of that month is owed.
        const early = await h.lease({ endDate: d('2027-06-15') });
        await h.post(today);
        await terminateLease(h.organizationId, early.id, client, today, d('2027-01-20'));
        expect(await h.rent(early.id)).toEqual([JANUARY]);
      }));

    it('follows the end date when that is moved', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const ends = async (id: string, endDate: string, start = '2026-01-16') => {
          await updateLeaseTerms(
            h.organizationId,
            id,
            terms(start, { endDate: d(endDate) }),
            client,
            now,
          );
          await h.post();
          return h.rent(id);
        };
        const lease = await h.lease();
        await h.post();
        expect(await h.rent(lease.id)).toEqual([FIRST_HALF]);
        expect(await ends(lease.id, '2027-01-31')).toEqual([FIRST_HALF, SECOND_HALF]);
        expect(await ends(lease.id, '2027-01-20')).toEqual([
          FIRST_HALF,
          ['2027-01-16', '2027-01-20', 241.93],
        ]);
        expect(await ends(lease.id, '2027-06-30')).toEqual([FIRST_HALF, SECOND_HALF]);
      }));

    it('charges no day twice where the lease began sooner than it said', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const today = new Date('2027-01-12T15:00:00.000Z');
        const row = await h.lease({ status: 'DRAFT' });
        const start = async (from: string, to: string) => {
          const { id } = await createLease(
            ...([h.organizationId, row.unitId, row.tenantId] as const),
            ...([terms(from), 'ACTIVE', client] as const),
          );
          await h.post(today);
          const before = await h.rent(id);
          await updateLeaseTerms(h.organizationId, id, terms(to), client, today);
          await h.post(today);
          const after = await h.rent(id);
          await client.charge.deleteMany({ where: { leaseId: id } });
          await client.lease.update({ where: { id }, data: { status: 'DRAFT' } });
          return [before, after];
        };
        const TENTH = ['2027-01-10', null, 1064.52];
        expect(await start('2027-01-10', '2027-01-01')).toEqual([
          [TENTH],
          [['2027-01-01', '2027-01-09', 435.48], TENTH],
        ]);
        expect(await start('2027-01-10', '2027-01-04')).toEqual([
          [TENTH],
          [['2027-01-04', '2027-01-09', 290.32], TENTH],
        ]);
      }));

    it('gets its other half when it is kept month to month after all', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const lease = await h.lease();
        await h.post();
        const from = (day: string, at = later) =>
          chargeFrom(h.organizationId, lease.id, day, 'Jordan Mills', { client, now: at });
        await from('2027-01-16');
        expect(await h.rent(lease.id)).toEqual([FIRST_HALF, SECOND_HALF, FEBRUARY]);
        await h.post(later);
        expect(await h.rent(lease.id)).toHaveLength(3);
        const events = await notesOn(client, { leaseId: lease.id });
        expect(events.at(-1)?.message).toBe('Kept month to month, rent from Jan 16, 2027');

        // From the next month on, and the days in between later.
        const other = await h.lease();
        await h.post();
        const add = (day: string) =>
          chargeFrom(h.organizationId, other.id, day, 'Jordan Mills', { client, now: later });
        await add('2027-02-01');
        await h.post(later);
        expect(await h.rent(other.id)).toEqual([FIRST_HALF, FEBRUARY]);
        await add('2027-01-16');
        expect(await h.rent(other.id)).toEqual([FIRST_HALF, SECOND_HALF, FEBRUARY]);
        await expect(add('2027-01-16')).rejects.toThrow('This has changed. Reload the page.');
      }));

    it('stays in full on a fixed lease that was charged for it before, but nobody pays twice', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        /** Charged for all of January, as it used to be. */
        const old = async () => {
          const lease = await h.lease({ prorateLastMonth: false });
          await h.post();
          await client.lease.update({ where: { id: lease.id }, data: { prorateLastMonth: true } });
          return lease;
        };
        const moving = await old();
        await moving.next('2027-01-16', {}, await h.tenant('Sam Chen'));
        expect(await h.rent(moving.id)).toEqual([JANUARY]);
        const leaving = await old();
        await recordNotice(
          h.organizationId,
          leaving.id,
          { noticeGivenAt: d('2026-12-20'), moveOutDate: d('2027-01-10') },
          'Jordan Mills',
          client,
        );
        expect(await h.rent(leaving.id)).toEqual([JANUARY]);
        const renewed = await old();
        await renewed.next('2027-01-16');
        expect(await h.rent(renewed.id)).toEqual([FIRST_HALF]);
      }));

    it('keeps leases whose first days were free on a full last month', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const free = await h.lease({ prorateFirstMonth: false });
        const byTheDay = await h.lease();
        const file = 'prisma/migrations/20261223120000_rent_by_the_day/migration.sql';
        const updates = readFileSync(file, 'utf8')
          .split(/;\s*$/m)
          .map((statement) => statement.trim())
          .filter((statement) => /^UPDATE "Lease"/.test(statement));
        expect(updates).toHaveLength(1);
        await client.$executeRawUnsafe(updates[0]);
        await h.post();
        expect(await h.rent(free.id)).toEqual([JANUARY]);
        expect(await h.rent(byTheDay.id)).toEqual([FIRST_HALF]);
      }));

    it('can’t be changed on a lease that is signed', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const signed = await h.lease({ eSignStatus: 'SIGNED' });
        await expect(
          client.$transaction((tx) =>
            tx.lease.update({ where: { id: signed.id }, data: { prorateLastMonth: false } }),
          ),
        ).rejects.toThrow('Historical signed terms are immutable');
      }));
  },
);
