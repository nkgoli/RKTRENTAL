import type { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { connect } from '@/lib/db/connect';
import { reopenStatement } from '@/lib/deposits/send';
import { addLateFees, setLateFees } from '@/lib/ledger/automatic-fees';
import { changeLastDay, loadEnding, reopenEnded } from '@/lib/leases/ended';
import { recordNotice, removeNotice } from '@/lib/leases/events';
import { createLease, terminateLease, type Terms } from '@/lib/leases/service';
import { sendNotices } from '@/lib/notifications/run';
import { setNotice } from '@/lib/notifications/settings';
import { moveOutTenant } from '@/lib/tenants/service';
import { changeTo } from './charges';
import { leave, send, year } from './deposit-landlord';
import { createLandlord, d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';
import { stayLandlord } from './stay-landlord';

const at = (day: string) => new Date(`${day}T15:00:00.000Z`);
const now = at('2027-01-25');
const iso = (date: Date | null) => date && date.toISOString().slice(0, 10);
const BY = 'Jordan Mills';

/** A lease that was ended by mistake, or on the wrong day, and a notice nobody gave. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('undoing an ending (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  async function landlord(client: PrismaClient) {
    const h = await createLandlord(client, now);
    const { organizationId } = h;
    /** From month to month at $1,500 since November. December and January are charged. */
    const lease = async (
      data: Partial<Prisma.LeaseUncheckedCreateInput> & { tenantId?: string } = {},
    ) => {
      const row = await h.lease({
        startDate: d('2025-11-01'),
        endDate: d('2026-10-31'),
        monthlyRent: '1500.00',
        eSignStatus: 'NOT_SENT',
        ...data,
      });
      await h.post(at('2026-12-01'));
      await h.post(at('2027-01-01'));
      return row;
    };
    const fixed = {
      ...{ startDate: d('2026-12-01'), endDate: d('2027-11-30') },
      term: 'FIXED' as const,
    };
    const read = (id: string) =>
      client.lease.findUniqueOrThrow({
        where: { id },
        include: { unit: { select: { status: true } } },
      });
    const charges = (leaseId: string) =>
      client.charge.findMany({ where: { leaseId }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }] });
    /** Since when, until when if that isn't the whole month, and how much. */
    const rent = async (leaseId: string) =>
      (await charges(leaseId))
        .filter(({ kind }) => kind === 'RENT')
        .map((charge) => [iso(charge.dueDate), iso(charge.coversThrough), Number(charge.amount)]);
    const said = async (leaseId: string) =>
      (await notesOn(client, { leaseId, kind: 'NOTE', area: null })).map(
        ({ actorName, message }) => `${actorName}: ${message}`,
      );
    const leaves = (
      { id, tenantId }: { id: string; tenantId: string },
      day?: string,
      today = now,
    ) => moveOutTenant(organizationId, tenantId, id, client, today, day ? d(day) : undefined, BY);
    const ends = (id: string, day?: string, today = now) =>
      terminateLease(organizationId, id, client, today, day ? d(day) : undefined, BY);
    const reopen = (id: string, today = now) =>
      reopenEnded(organizationId, id, BY, { client, now: today });
    const move = (id: string, day: string, today = now) =>
      changeLastDay(organizationId, id, d(day), BY, { client, now: today });
    const ending = (id: string, today = now) =>
      loadEnding(organizationId, id, { client, now: today, money: true });
    const next = async (
      unitId: string,
      tenantId: string,
      start: string,
      change: Partial<Terms> = {},
    ) =>
      (
        await createLease(
          organizationId,
          unitId,
          tenantId,
          {
            startDate: d(start),
            endDate: d('2027-12-31'),
            monthlyRent: '1500.00',
            deposit: '0.00',
            lateFee: '0.00',
            graceDays: 5,
            ...change,
          },
          'ACTIVE',
          client,
        )
      ).id;
    return {
      ...h,
      ...{ lease, fixed, read, charges, rent, said, leaves, ends, reopen, move, ending, next },
    };
  }

  const DECEMBER = ['2026-12-01', null, 1500];
  const JANUARY = ['2027-01-01', null, 1500];
  const TEN_DAYS = ['2027-01-01', '2027-01-10', 483.87];

  it('leaves a lease as it was, with every charge it had', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      for (const how of ['moved out', 'terminated']) {
        const lease = await h.lease();
        await recordNotice(
          h.organizationId,
          lease.id,
          { noticeGivenAt: d('2026-12-28'), moveOutDate: d('2027-02-28') },
          BY,
          client,
        );
        const [before, charges] = [await h.read(lease.id), await h.charges(lease.id)];
        expect(charges).toHaveLength(2);

        if (how === 'moved out') await h.leaves(lease, '2027-01-10');
        else await h.ends(lease.id, '2027-01-10');
        expect(await h.rent(lease.id)).toEqual([DECEMBER, TEN_DAYS]);
        expect(await h.read(lease.id)).toMatchObject({
          status: how === 'moved out' ? 'ENDED' : 'TERMINATED',
          moveOutDate: d('2027-01-10'),
          unit: { status: 'VACANT' },
        });
        expect(await h.ending(lease.id)).toEqual({
          days: { value: '2027-01-10', min: '2025-11-01', max: '2027-01-25' },
          reopen: { draft: false, rent: true, autopay: [] },
        });

        await h.reopen(lease.id);
        expect(await h.charges(lease.id)).toEqual(charges);
        expect({ ...(await h.read(lease.id)), updatedAt: null }).toEqual({
          ...before,
          updatedAt: null,
        });
        expect(await h.said(lease.id)).toEqual([
          how === 'moved out'
            ? 'Jordan Mills: Moved out Jan 10, 2027'
            : 'Jordan Mills: Lease terminated, last day Jan 10, 2027',
          'Jordan Mills: Lease reopened',
        ]);
        // Once is enough.
        await expect(h.reopen(lease.id)).rejects.toThrow('This has changed. Reload the page.');
        expect(await h.ending(lease.id)).toBeNull();
      }
    }));

  it('charges the months in which the lease counted as over', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease();
      await h.leaves(lease, '2027-01-10');
      const march = at('2027-03-05');
      await h.post(march);
      expect(await h.rent(lease.id)).toEqual([DECEMBER, TEN_DAYS]);
      await h.reopen(lease.id, march);
      const all = [DECEMBER, JANUARY, ['2027-02-01', null, 1500], ['2027-03-01', null, 1500]];
      expect(await h.rent(lease.id)).toEqual(all);
      expect((await h.charges(lease.id)).slice(2).map(({ createdAt }) => createdAt)).toEqual([
        march,
        march,
      ]);
      await h.post(march);
      expect(await h.rent(lease.id)).toEqual(all);
    }));

  it('asks for nothing from before the app kept its rent', () =>
    rolledBack(prisma, async (client) => {
      const h = await createLandlord(client, now);
      const { id, tenantId } = await h.lease();
      await moveOutTenant(h.organizationId, tenantId, id, client, at('2026-11-20'), undefined, BY);
      expect(await h.rent(id)).toEqual([]);
      await reopenEnded(h.organizationId, id, BY, { client, now });
      expect(await h.rent(id)).toEqual(['2027-01-01']);
    }));

  it('gives an unsigned term its end date back, and a signed one never loses it', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      for (const eSignStatus of ['NOT_SENT', 'SIGNED_ELSEWHERE'] as const) {
        const lease = await h.lease({ ...h.fixed, eSignStatus });
        await h.ends(lease.id, '2027-01-10');
        const over = await h.read(lease.id);
        expect(iso(over.endDate)).toBe(eSignStatus === 'NOT_SENT' ? '2027-01-10' : '2027-11-30');
        // Whoever leaves before the end owes the month.
        expect(await h.rent(lease.id)).toEqual([DECEMBER, JANUARY]);
        await h.reopen(lease.id);
        expect(await h.read(lease.id)).toMatchObject({
          status: 'ACTIVE',
          endDate: d('2027-11-30'),
          moveOutDate: null,
          beforeEnd: null,
          takenRent: null,
        });
      }
    }));

  it('brings a late fee back with its rent, and charges none for the time in between', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      await setLateFees(h.organizationId, true, { client, now: at('2026-11-20') });
      const round = (today: Date) => addLateFees(h.organizationId, { client, now: today });

      // January was late when the lease ended in December, as it said by mistake.
      const lease = await h.lease();
      await h.pay(lease.id, '1500.00', '2026-12-01');
      expect(await round(at('2027-01-08'))).toBe(1);
      const charges = await h.charges(lease.id);
      expect(charges.map(({ kind }) => kind)).toEqual(['RENT', 'RENT', 'LATE_FEE']);
      await h.leaves(lease, '2026-12-31', at('2027-01-09'));
      expect(await h.rent(lease.id)).toEqual([DECEMBER]);
      expect(await h.charges(lease.id)).toHaveLength(1);
      await h.reopen(lease.id, at('2027-01-12'));
      expect(await h.charges(lease.id)).toEqual(charges);
      expect(await round(at('2027-01-12'))).toBe(0);

      // It turned late while nobody was asked for it.
      const other = await h.lease();
      await h.pay(other.id, '1500.00', '2026-12-01');
      await h.leaves(other, '2026-12-31', at('2027-01-03'));
      await h.reopen(other.id, at('2027-01-09'));
      expect(await h.rent(other.id)).toEqual([DECEMBER, JANUARY]);
      expect((await h.charges(other.id))[1].createdAt).toEqual(at('2027-01-09'));
      expect(await round(at('2027-01-12'))).toBe(0);

      // Put right in time, it is late like any other.
      const soon = await h.lease();
      await h.pay(soon.id, '1500.00', '2026-12-01');
      const [, asked] = await h.charges(soon.id);
      await h.leaves(soon, '2026-12-31', at('2027-01-03'));
      await h.reopen(soon.id, at('2027-01-04'));
      expect((await h.charges(soon.id))[1]).toEqual(asked);
      expect(await round(at('2027-01-12'))).toBe(1);
    }));

  it('emails nobody that they are late with rent the app had taken off', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      await setNotice({ organizationId, subjectId: 'jordan' }, 'RENT_LATE', true, {
        ...{ client, now: at('2026-12-20') },
      });
      const mails = async (today: Date) => {
        const channel = {
          mode: 'sandbox',
          origin: 'https://rentals.example',
          transport: { name: 'mock', send: vi.fn() },
        } as const;
        await sendNotices(organizationId, channel, { client, now: today });
        return client.emailDelivery.count({ where: { organizationId } });
      };
      const lease = await h.lease();
      await client.tenant.update({
        where: { id: lease.tenantId },
        data: { email: 'alex@example.test' },
      });
      await h.pay(lease.id, '1500.00', '2026-12-01');
      await h.leaves(lease, '2026-12-31', at('2027-01-03'));
      await h.reopen(lease.id, at('2027-01-09'));
      expect(await mails(at('2027-01-09'))).toBe(0);
      // The same rent, had it been there all along.
      await client.charge.updateMany({
        where: { leaseId: lease.id, dueDate: d('2027-01-01') },
        data: { createdAt: at('2027-01-01') },
      });
      expect(await mails(at('2027-01-09'))).toBe(1);
    }));

  it('keeps what a manager has changed since', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const change = async (leaseId: string, index: number, to: number, payBy?: string) => {
        const charge = (await h.charges(leaseId))[index];
        const editor = { organizationId: h.organizationId, name: BY };
        await changeTo(client, editor, charge.id, to, { payBy: payBy ? d(payBy) : null });
      };
      // Changed before: it comes back as that.
      const less = await h.lease();
      await change(less.id, 1, 100_000);
      const charges = await h.charges(less.id);
      await h.leaves(less, '2027-01-10');
      expect(await h.rent(less.id)).toEqual([DECEMBER, TEN_DAYS]);
      await h.reopen(less.id);
      expect(await h.charges(less.id)).toEqual(charges);
      // Also where all of it had come off.
      const later = await h.lease();
      await change(later.id, 1, 140_000, '2027-01-20');
      const before = await h.charges(later.id);
      await h.leaves(later, '2026-12-31');
      expect(await h.rent(later.id)).toEqual([DECEMBER]);
      await h.reopen(later.id);
      expect(await h.charges(later.id)).toEqual(before);

      // Waived after it had ended: only the other days are asked for.
      const waived = await h.lease();
      await h.leaves(waived, '2027-01-10');
      await change(waived.id, 1, 0);
      await h.reopen(waived.id);
      expect(await h.rent(waived.id)).toEqual([
        DECEMBER,
        ['2027-01-01', '2027-01-10', 0],
        ['2027-01-11', null, 1016.13],
      ]);
    }));

  it('takes the leases along that ended with it', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const first = await h.lease();
      await recordNotice(
        h.organizationId,
        first.id,
        { noticeGivenAt: d('2026-12-01'), moveOutDate: d('2026-12-31') },
        BY,
        client,
      );
      const second = await h.next(first.unitId, first.tenantId, '2027-01-01');
      await h.post();
      const charges = [await h.charges(first.id), await h.charges(second)];
      await h.ends(second, '2027-01-20');
      expect(await h.read(first.id)).toMatchObject({ status: 'ENDED', moveOutDate: null });
      // They went on with the next one, so nobody left at the end of the first.
      expect(await h.ending(first.id)).toEqual({ days: null, reopen: null });
      await expect(h.move(first.id, '2026-12-20')).rejects.toThrow('This has changed.');
      await expect(h.reopen(first.id)).rejects.toThrow(
        'They went on with the lease from Jan 1, 2027. Reopen that one.',
      );
      await h.reopen(second);
      expect(await h.read(first.id)).toMatchObject({
        status: 'ACTIVE',
        moveOutDate: d('2026-12-31'),
      });
      expect(await h.read(second)).toMatchObject({ status: 'ACTIVE', moveOutDate: null });
      expect([await h.charges(first.id), await h.charges(second)]).toEqual(charges);
    }));

  it('goes on until the next lease of the same people', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const first = await h.lease();
      const second = await h.next(first.unitId, first.tenantId, '2027-01-01');
      await h.ends(first.id, '2026-12-20');
      expect(await h.rent(first.id)).toEqual([['2026-12-01', '2026-12-20', 967.74]]);
      expect((await h.ending(first.id))?.reopen).toEqual({
        ...{ draft: false, rent: true, autopay: [] },
      });
      await h.reopen(first.id);
      expect(await h.rent(first.id)).toEqual([DECEMBER]);
      expect(await h.read(first.id)).toMatchObject({ status: 'ACTIVE', moveOutDate: null });
      expect(await h.read(second)).toMatchObject({ status: 'ACTIVE', moveOutDate: null });
    }));

  it('hands the home over again to a lease that had been called off', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const early = at('2027-01-05');
      const [paid, open] = [await h.lease(), await h.lease()];
      const renewals = [
        await h.next(paid.unitId, paid.tenantId, '2027-01-16'),
        await h.next(open.unitId, open.tenantId, '2027-01-16'),
      ];
      const half = ['2027-01-01', '2027-01-15', 725.81];
      for (const [index, lease] of [paid, open].entries()) {
        expect(await h.rent(lease.id)).toEqual([DECEMBER, half]);
        await h.ends(renewals[index], undefined, early);
        await h.post(early);
        expect(await h.rent(lease.id)).toEqual([DECEMBER, half, ['2027-01-16', null, 774.19]]);
        expect(await h.said(renewals[index])).toEqual([
          'Jordan Mills: Lease called off before it began',
        ]);
        expect(await h.ending(renewals[index], early)).toEqual({
          days: null,
          reopen: { draft: false, rent: false, autopay: [] },
        });
      }
      await h.reopen(renewals[1], early);
      expect(await h.rent(open.id)).toEqual([DECEMBER, half]);
      expect(await h.read(renewals[1])).toMatchObject({ status: 'ACTIVE', moveOutDate: null });
      await h.post(at('2027-01-16'));
      expect(await h.rent(renewals[1])).toEqual([['2027-01-16', null, 774.19]]);

      // Whoever has paid for the whole month on the lease before it keeps that.
      await h.pay(paid.id, '3000.00', '2027-01-05');
      await expect(h.reopen(renewals[0], early)).rejects.toMatchObject({
        message: 'Rent for Jan 2027 is paid on the lease before it.',
      });
      expect(await h.read(renewals[0])).toMatchObject({ status: 'TERMINATED' });
    }));

  it('says who lives there by now', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const dana = await h.tenant('Dana Das');
      const lease = await h.lease();
      await h.leaves(lease, '2027-01-10');
      const next = await h.next(lease.unitId, dana, '2027-01-15');
      await expect(h.reopen(lease.id)).rejects.toThrow(
        'Dana Das has a lease here from Jan 15, 2027.',
      );
      expect(await h.ending(lease.id)).toEqual({
        days: { value: '2027-01-10', min: '2025-11-01', max: '2027-01-15' },
        reopen: null,
      });
      await h.ends(next, '2027-01-20');
      await expect(h.reopen(lease.id)).rejects.toThrow(
        'Dana Das lived here from Jan 15, 2027 to Jan 20, 2027.',
      );

      // A term with somebody waiting for it to end.
      const term = await h.lease({ ...h.fixed, endDate: d('2027-02-28') });
      await h.ends(term.id, '2027-01-10');
      const march = await h.next(term.unitId, dana, '2027-03-01');
      expect((await h.ending(term.id))?.reopen).toEqual({ draft: false, rent: true, autopay: [] });
      await h.reopen(term.id);
      expect(await h.rent(term.id)).toEqual([DECEMBER, JANUARY]);
      expect(await h.read(term.id)).toMatchObject({ status: 'ACTIVE', endDate: d('2027-02-28') });
      // Somebody who comes sooner is in the way, and still can be called off.
      await h.ends(march);
      await h.ends(term.id, '2027-01-10');
      const february = await h.next(term.unitId, dana, '2027-02-01');
      expect((await h.ending(term.id))?.reopen).not.toBeNull();
      await expect(h.reopen(term.id)).rejects.toThrow(
        'Dana Das has a lease here from Feb 1, 2027.',
      );
      await h.ends(february);
      await h.reopen(term.id);

      // One that was called off, and somebody has moved in for it.
      const planned = await h.next(await h.home(), await h.tenant('Kim Lee'), '2027-02-01');
      await h.ends(planned);
      const { unitId } = await h.read(planned);
      await h.next(unitId, dana, '2027-01-20', { endDate: d('2027-06-30') });
      await expect(h.reopen(planned)).rejects.toThrow(
        'Dana Das has a lease here from Jan 20, 2027.',
      );

      // Or somebody has stayed past the day on which it was to begin.
      const kim = await h.lease({ tenantId: await h.tenant('Kim Lee') });
      const after = await h.next(kim.unitId, dana, '2027-02-01');
      await h.ends(after);
      const later = at('2027-02-15');
      await h.leaves(kim, '2027-02-10', later);
      await expect(h.reopen(after, later)).rejects.toThrow(
        'Kim Lee lived here from Nov 1, 2025 to Feb 10, 2027.',
      );

      const archived = await h.lease();
      await h.leaves(archived);
      await client.unit.update({ where: { id: archived.unitId }, data: { status: 'ARCHIVED' } });
      await expect(h.reopen(archived.id)).rejects.toThrow('This home is archived.');
    }));

  it('waits until a deposit statement that was sent is open again', () =>
    rolledBack(prisma, async (client) => {
      const h = await stayLandlord(client, at('2027-01-04'));
      const lease = await year(h, client);
      await leave(h, client, lease.id);
      const options = { client, now: at('2027-01-04') };
      const [reopen, move] = [
        () => reopenEnded(h.organizationId, lease.id, BY, options),
        () => changeLastDay(h.organizationId, lease.id, d('2026-12-20'), BY, options),
      ];
      const { id } = await client.depositReturn.findFirstOrThrow({ where: { leaseId: lease.id } });
      await send(h, client, lease.id);
      for (const change of [reopen, move])
        await expect(change()).rejects.toThrow('The deposit statement was sent. Reopen it first.');
      await reopenStatement(h.jordan, lease.id, options);
      await move();
      await reopen();
      expect(await client.lease.findUnique({ where: { id: lease.id } })).toMatchObject({
        status: 'ACTIVE',
        moveOutDate: null,
      });
      // What was prepared stays for the day they do leave.
      expect(await client.depositReturn.findMany({ where: { leaseId: lease.id } })).toMatchObject([
        { id, sentAt: null },
      ]);
    }));

  it('knows a draft that was discarded, and goes by the dates of an older lease', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      const [unitId, tenantId] = [await h.home(), await h.tenant()];
      const older = (data: Partial<Prisma.LeaseUncheckedCreateInput>) =>
        h.lease({
          ...{ unitId, tenantId, startDate: d('2027-02-01'), endDate: d('2028-01-31') },
          ...{ status: 'TERMINATED', moveOutDate: d('2027-02-01'), ...data },
        });
      const draft = await older({});
      expect((await h.ending(draft.id))?.reopen).toEqual({
        ...{ draft: true, rent: false, autopay: [] },
      });
      await h.reopen(draft.id);
      expect(await h.read(draft.id)).toMatchObject({ status: 'DRAFT', moveOutDate: null });
      expect(await h.said(draft.id)).toEqual(['Jordan Mills: Draft reopened']);
      const signed = await older({ eSignStatus: 'SIGNED' });
      expect((await h.ending(signed.id))?.reopen).toMatchObject({ draft: false });
      await h.reopen(signed.id);
      expect(await h.read(signed.id)).toMatchObject({
        status: 'ACTIVE',
        unit: { status: 'OCCUPIED' },
      });

      // One that ran: the app didn't write down yet what it had been.
      const lease = await h.lease();
      await h.leaves(lease, '2027-01-10');
      await client.$executeRaw`UPDATE "Lease" SET "beforeEnd" = NULL, "takenRent" = NULL WHERE "id" = ${lease.id} AND "organizationId" = ${organizationId}`;
      await h.reopen(lease.id);
      expect(await h.read(lease.id)).toMatchObject({ status: 'ACTIVE', moveOutDate: null });
      expect(await h.rent(lease.id)).toEqual([DECEMBER, TEN_DAYS, ['2027-01-11', null, 1016.13]]);
    }));

  it('says whose autopay stays off', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease();
      const [kim, alex] = [await h.tenant('Kim Lee'), lease.tenantId];
      await client.leaseTenant.create({
        data: { organizationId: h.organizationId, leaseId: lease.id, tenantId: kim },
      });
      const autopay = async (tenantId: string, stoppedAt: Date | null) =>
        client.autopay.create({
          data: {
            ...{ organizationId: h.organizationId, unitId: lease.unitId, tenantId, stoppedAt },
            ...{ upTo: '1500.00', since: at('2026-12-01'), agreedAt: at('2026-12-01') },
            paymentMethodId: await h.method(tenantId),
          },
        });
      // Alex had turned it off before.
      await autopay(alex, at('2027-01-02'));
      const { id } = await autopay(kim, null);
      await h.leaves(lease, '2027-01-10');
      expect((await h.ending(lease.id))?.reopen?.autopay).toEqual([]);
      await client.autopay.update({ where: { id }, data: { stoppedAt: at('2027-01-26') } });
      expect((await h.ending(lease.id))?.reopen?.autopay).toEqual(['Kim Lee']);
      const helper = { client, now, money: false };
      expect((await loadEnding(h.organizationId, lease.id, helper))?.reopen?.autopay).toEqual([]);
    }));

  describe('the last day', () => {
    it('moves either way, and the rent follows', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const lease = await h.lease();
        await h.leaves(lease, '2027-01-10');
        await h.move(lease.id, '2027-01-20');
        const twenty = ['2027-01-01', '2027-01-20', 967.74];
        expect(await h.rent(lease.id)).toEqual([DECEMBER, twenty]);
        await h.move(lease.id, '2026-12-20');
        expect(await h.rent(lease.id)).toEqual([['2026-12-01', '2026-12-20', 967.74]]);
        await h.move(lease.id, '2027-01-20');
        expect(await h.rent(lease.id)).toEqual([DECEMBER, twenty]);
        // The same day again is no change.
        await h.move(lease.id, '2027-01-20');
        expect(await h.said(lease.id)).toEqual([
          'Jordan Mills: Moved out Jan 10, 2027',
          'Jordan Mills: Last day moved from Jan 10, 2027 to Jan 20, 2027',
          'Jordan Mills: Last day moved from Jan 20, 2027 to Dec 20, 2026',
          'Jordan Mills: Last day moved from Dec 20, 2026 to Jan 20, 2027',
        ]);
        await h.reopen(lease.id);
        expect(await h.rent(lease.id)).toEqual([DECEMBER, JANUARY]);
      }));

    it('charges the months that nobody was asked for', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const lease = await h.lease();
        await h.leaves(lease, '2027-01-10');
        const april = at('2027-04-02');
        await h.move(lease.id, '2027-03-15', april);
        expect(await h.rent(lease.id)).toEqual([
          ...[DECEMBER, JANUARY, ['2027-02-01', null, 1500]],
          ['2027-03-01', '2027-03-15', 725.81],
        ]);
        // One that was over when it was added never asked for any.
        const past = await h.lease({
          ...{ eSignStatus: 'SIGNED_ELSEWHERE', status: 'ENDED', term: 'FIXED' },
          ...{ moveOutDate: d('2026-10-31'), chargedFrom: d('2026-11-01') },
        });
        expect((await h.ending(past.id, april))?.reopen).toBeNull();
        await h.move(past.id, '2026-12-15', april);
        expect(await h.rent(past.id)).toEqual([]);
        expect(await h.read(past.id)).toMatchObject({
          ...{ moveOutDate: d('2026-12-15'), endDate: d('2026-10-31') },
          ...{ term: 'FIXED_THEN_MONTHLY', chargedFrom: d('2027-01-01') },
        });
        expect((await h.ending(past.id, april))?.reopen).toBeNull();
      }));

    it('keeps the end date that a lease was signed for', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        for (const eSignStatus of ['NOT_SENT', 'SIGNED_ELSEWHERE'] as const) {
          const signed = eSignStatus !== 'NOT_SENT';
          const lease = await h.lease({ ...h.fixed, endDate: d('2027-01-20'), eSignStatus });
          await h.ends(lease.id, '2026-12-10');
          // They left before the end, so that month is theirs to pay.
          expect(await h.rent(lease.id)).toEqual([DECEMBER]);
          await h.move(lease.id, '2027-01-15');
          expect(await h.read(lease.id)).toMatchObject({
            moveOutDate: d('2027-01-15'),
            endDate: signed ? d('2027-01-20') : d('2027-01-15'),
          });
          const twenty = ['2027-01-01', '2027-01-20', 967.74];
          expect(await h.rent(lease.id)).toEqual([DECEMBER, twenty]);
          await h.move(lease.id, '2027-01-24');
          expect(await h.read(lease.id)).toMatchObject({
            moveOutDate: d('2027-01-24'),
            endDate: d('2027-01-20'),
          });
          expect(await h.rent(lease.id)).toEqual([DECEMBER, twenty]);
        }
        // Of an older one nobody knows what its end date was.
        const older = await h.lease({
          ...{ ...h.fixed, status: 'ENDED', endDate: d('2027-01-10'), moveOutDate: null },
        });
        expect((await h.ending(older.id))?.days?.value).toBe('2027-01-10');
        await h.move(older.id, '2027-01-18');
        expect(await h.read(older.id)).toMatchObject({
          ...{ endDate: d('2027-01-18'), moveOutDate: d('2027-01-18') },
        });
        await h.move(older.id, '2027-01-05');
        expect(await h.read(older.id)).toMatchObject({
          ...{ endDate: d('2027-01-05'), moveOutDate: d('2027-01-05') },
        });
      }));

    it('is one on which they can have left', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const lease = await h.lease();
        await h.leaves(lease, '2027-01-10');
        await h.next(lease.unitId, await h.tenant('Dana Das'), '2027-01-15');
        for (const [day, message] of [
          ['2027-01-26', 'Choose today or an earlier day.'],
          ['2025-10-31', 'This is before the lease started.'],
          ['2027-01-16', 'The next lease here started Jan 15, 2027.'],
        ])
          await expect(h.move(lease.id, day)).rejects.toMatchObject({ message, field: 'left' });
        // One can move out on the day the next one moves in.
        await h.move(lease.id, '2027-01-15');
        const active = await h.lease();
        await expect(h.move(active.id, '2027-01-15')).rejects.toThrow('This has changed.');
      }));

    it('decides when the deposit is due back, and opens its statement', () =>
      rolledBack(prisma, async (client) => {
        const h = await landlord(client);
        const lease = await h.lease({ deposit: '1000.00' });
        await h.leaves(lease, '2026-11-30');
        expect(await client.depositReturn.count({ where: { leaseId: lease.id } })).toBe(1);
        await client.depositReturn.deleteMany({ where: { leaseId: lease.id } });
        await h.move(lease.id, '2027-01-20');
        expect(await client.depositReturn.count({ where: { leaseId: lease.id } })).toBe(1);
      }));
  });

  it('removes a notice, and charges rent again', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease();
      const charges = await h.charges(lease.id);
      const notice = (moveOutDate: string) =>
        recordNotice(
          h.organizationId,
          lease.id,
          { noticeGivenAt: d('2026-12-28'), moveOutDate: d(moveOutDate) },
          BY,
          client,
        );
      const remove = (today = now) =>
        removeNotice(h.organizationId, lease.id, BY, { client, now: today });
      await notice('2027-01-10');
      expect(await h.rent(lease.id)).toEqual([DECEMBER, TEN_DAYS]);
      await remove();
      expect(await h.charges(lease.id)).toEqual(charges);
      expect(await h.read(lease.id)).toMatchObject({
        ...{ status: 'ACTIVE', noticeGivenAt: null, moveOutDate: null, takenRent: null },
      });
      expect(await h.said(lease.id)).toEqual(['Jordan Mills: Notice removed']);
      await expect(remove()).rejects.toThrow('This has changed. Reload the page.');
      // Nobody left when they said, and the next month has begun.
      await notice('2027-01-31');
      await h.post(at('2027-02-03'));
      expect(await h.rent(lease.id)).toEqual([DECEMBER, JANUARY]);
      await remove(at('2027-02-03'));
      expect(await h.rent(lease.id)).toEqual([DECEMBER, JANUARY, ['2027-02-01', null, 1500]]);
      await h.leaves(lease, '2027-01-10');
      await expect(remove()).rejects.toThrow('This has changed. Reload the page.');
    }));

  it('is for the landlord whose lease it is', () =>
    rolledBack(prisma, async (client) => {
      const [h, other] = [await landlord(client), await landlord(client)];
      const lease = await h.lease();
      await h.leaves(lease, '2027-01-10');
      const before = await h.read(lease.id);
      for (const change of [
        () => other.reopen(lease.id),
        () => other.move(lease.id, '2027-01-12'),
        () => removeNotice(other.organizationId, lease.id, BY, { client, now }),
      ])
        await expect(change()).rejects.toThrow('Lease not found.');
      expect(await other.ending(lease.id)).toBeNull();
      expect(await h.read(lease.id)).toEqual(before);
    }));
});
