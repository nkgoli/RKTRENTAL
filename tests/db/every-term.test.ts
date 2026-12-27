import type { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { connect } from '@/lib/db/connect';
import { addLateFees, setLateFees } from '@/lib/ledger/automatic-fees';
import { rentKey } from '@/lib/ledger/core';
import { chargeFrom } from '@/lib/leases/monthly';
import { createLease, terminateLease } from '@/lib/leases/service';
import { beginRentChanges } from '@/lib/leases/steps';
import {
  OwedChanges,
  removeRentChange,
  updateLeaseTerms,
  type TermsOptions,
  type TermsUpdate,
} from '@/lib/leases/terms';
import { changeTo } from './charges';
import { createLandlord, d } from './landlord';
import { notesOn } from './notes';
import { rolledBack } from './rolled-back';

const at = (day: string) => new Date(`${day}T15:00:00.000Z`);
const now = at('2027-03-10');
const iso = (date: Date | null) => date && date.toISOString().slice(0, 10);
const BY = 'Jordan Mills';

/** What a manager changes about a lease that runs, and what becomes of the rent it was charged. */
describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('every term by hand (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  async function landlord(client: PrismaClient) {
    const h = await createLandlord(client, now);
    const { organizationId } = h;
    const months = ['2026-12-28', '2027-01-28', '2027-02-28', '2027-03-01'].map(at);
    /** One year at $1,500, due on the 1st, charged from its first month on. */
    const lease = async (
      data: Partial<Prisma.LeaseUncheckedCreateInput> & { tenantId?: string } = {},
    ) => {
      const row = await h.lease({
        ...{ startDate: d('2026-12-01'), endDate: d('2027-11-30'), term: 'FIXED' },
        ...{ monthlyRent: '1500.00', eSignStatus: 'NOT_SENT' },
        ...data,
      });
      for (const month of months) await h.post(month);
      return row;
    };
    /** The same made in the app, with its deposit and fees charged. */
    const begun = async (terms: Partial<Parameters<typeof createLease>[3]>) => {
      const [unitId, tenantId] = [await h.home(), await h.tenant()];
      const { id } = await createLease(
        organizationId,
        unitId,
        tenantId,
        {
          ...{ startDate: d('2027-01-01'), endDate: d('2027-12-31'), monthlyRent: '1500.00' },
          ...{ deposit: '1000.00', lateFee: '75.00', graceDays: 5 },
          ...terms,
        },
        'ACTIVE',
        client,
      );
      for (const month of months) await h.post(month);
      return { id, unitId, tenantId };
    };
    const read = (id: string) => client.lease.findUniqueOrThrow({ where: { id } });
    const change = (
      id: string,
      terms: TermsUpdate,
      options: Omit<TermsOptions, 'from'> & { from?: string | null } = {},
      today = now,
    ) =>
      updateLeaseTerms(organizationId, id, terms, client, today, {
        actorName: BY,
        ...options,
        from: options.from ? d(options.from) : null,
      });
    const charges = (leaseId: string) =>
      client.charge.findMany({ where: { leaseId }, orderBy: [{ dueDate: 'asc' }, { id: 'asc' }] });
    /** Since when, until when if that isn't the whole month, and how much. */
    const rent = async (leaseId: string) =>
      (await charges(leaseId))
        .filter(({ kind }) => kind === 'RENT')
        .map((charge) => [iso(charge.dueDate), iso(charge.coversThrough), Number(charge.amount)]);
    /** The deposit and the fees: what for, how much, due when. */
    const setup = async (leaseId: string) =>
      (await charges(leaseId)).flatMap(({ description, amount, originalAmount, dueDate }) =>
        description?.startsWith('setup:')
          ? [
              [
                description.replace(`:${leaseId}`, '').slice('setup:'.length),
                Number(amount),
                iso(dueDate),
                ...(originalAmount ? [`was ${Number(originalAmount)}`] : []),
              ],
            ]
          : [],
      );
    const said = async (leaseId: string) =>
      (await notesOn(client, { leaseId, kind: 'NOTE', area: null })).map(
        ({ actorName, message }) => `${actorName}: ${message}`,
      );
    /** The lease goes out to be signed in the app. */
    const sends = async ({ id: leaseId, tenantId }: { id: string; tenantId: string }) => {
      const email = `${tenantId}@example.test`;
      const user = await client.user.create({
        data: { organizationId, role: 'TENANT', name: 'Alex Rivera', email },
      });
      await client.tenant.update({ where: { id: tenantId }, data: { userId: user.id, email } });
      const party = {
        ...{ role: 'TENANT', tenantId, userId: user.id },
        ...{ expectedName: 'Alex Rivera', expectedEmail: email },
      };
      const agreement = await client.leaseAgreement.create({
        data: {
          ...{ organizationId, leaseId, version: 1, snapshotHash: 'a'.repeat(64) },
          ...{ snapshot: { parties: [party] }, parties: { create: party } },
        },
      });
      await client.lease.update({ where: { id: leaseId }, data: { eSignStatus: 'SENT' } });
      const stands = async () => {
        const { supersededAt } = await client.leaseAgreement.findUniqueOrThrow({
          where: { id: agreement.id },
        });
        const { eSignStatus } = await read(leaseId);
        return [eSignStatus, supersededAt ? 'superseded' : 'stands'];
      };
      return { user, email, agreement, stands };
    };
    /** Somebody signs it. */
    const signs = async (lease: { id: string; tenantId: string }) => {
      const { user, email, agreement, stands } = await sends(lease);
      const signedAt = at('2026-11-20');
      await client.leaseAgreementParty.updateMany({
        where: { agreementId: agreement.id },
        data: {
          ...{ signedAt, fullName: 'Alex Rivera', email, phone: '(512) 555-0100' },
          ...{ consent: true, consentVersion: '1' },
          ...{ authenticatedSubjectId: user.id, authenticatedEmail: email },
          ...{ authenticationVersion: 1, sessionIssuedAt: 1 },
        },
      });
      await client.lease.update({
        where: { id: lease.id },
        data: { eSignStatus: 'SIGNED', signedAt },
      });
      return stands;
    };
    return { ...h, lease, begun, read, change, charges, rent, setup, said, sends, signs };
  }

  const DECEMBER = ['2026-12-01', null, 1500];
  const JANUARY = ['2027-01-01', null, 1500];
  const FEBRUARY = ['2027-02-01', null, 1500];
  const MARCH = ['2027-03-01', null, 1500];
  const YEAR = [DECEMBER, JANUARY, FEBRUARY, MARCH];

  it('charges another rent from a month on, and plans one for later', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease();
      expect(await h.rent(id)).toEqual(YEAR);
      const ids = (await h.charges(id)).map((charge) => charge.id);
      await h.change(id, { monthlyRent: '1600' }, { from: '2027-02-01' });
      const raised = [DECEMBER, JANUARY, ['2027-02-01', null, 1600], ['2027-03-01', null, 1600]];
      expect(await h.rent(id)).toEqual(raised);
      expect((await h.charges(id)).map((charge) => charge.id)).toEqual(ids);
      const first = { from: '2026-12-01', rent: '1500.00', dueDay: 1 };
      const second = { from: '2027-02-01', rent: '1600.00', dueDay: 1 };
      expect(await h.read(id)).toMatchObject({ rentSteps: [first, second], rentDueDay: 1 });
      expect(Number((await h.read(id)).monthlyRent)).toBe(1600);

      // For later, only what it will say changes. Rent that is charged by then follows it.
      await h.change(id, { monthlyRent: '1700' }, { from: '2027-05-01' });
      const third = { from: '2027-05-01', rent: '1700.00', dueDay: 1 };
      expect(await h.read(id)).toMatchObject({ rentSteps: [first, second, third] });
      expect(Number((await h.read(id)).monthlyRent)).toBe(1600);
      expect(await h.rent(id)).toEqual(raised);
      for (const month of ['2027-04-01', '2027-05-01']) await h.post(at(month));
      expect((await h.rent(id)).slice(4)).toEqual([
        ['2027-04-01', null, 1600],
        ['2027-05-01', null, 1700],
      ]);
      expect(await h.said(id)).toEqual([
        `${BY}: Rent $1,500 → $1,600 from Feb 1, 2027`,
        `${BY}: Rent $1,600 → $1,700 from May 1, 2027`,
      ]);
      // As it was all along, again. What is planned for later stays.
      await h.change(id, { monthlyRent: '1550.50' });
      expect((await h.rent(id)).map(([, , amount]) => amount)).toEqual([
        ...Array(5).fill(1550.5),
        1700,
      ]);
      expect((await h.read(id)).rentSteps).toEqual([{ ...first, rent: '1550.50' }, third]);
      expect((await h.said(id)).at(-1)).toBe(`${BY}: Rent $1,600 → $1,550.50`);
    }));

  it('takes back what was planned', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease();
      await h.change(id, { monthlyRent: '1600' }, { from: '2027-05-01' });
      await h.change(id, { rentDueDay: 15 }, { from: '2027-06-01' });
      const remove = (day: string, today = now) =>
        removeRentChange(h.organizationId, id, d(day), BY, { client, now: today });
      await expect(remove('2027-07-01')).rejects.toThrow('This change is not planned any more.');
      await remove('2027-05-01');
      expect((await h.read(id)).rentSteps).toEqual([
        { from: '2026-12-01', rent: '1500.00', dueDay: 1 },
        { from: '2027-06-01', rent: '1500.00', dueDay: 15 },
      ]);
      await remove('2027-06-01');
      expect((await h.read(id)).rentSteps).toBeNull();
      expect((await h.said(id)).slice(2)).toEqual([
        `${BY}: Rent of $1,600 from May 1, 2027 taken back`,
        `${BY}: Due day 15th from Jun 1, 2027 taken back`,
      ]);

      // Rent of this month is charged already, also for a change that comes later in it.
      const other = await h.lease({ startDate: d('2026-12-15'), rentDueDay: 15 });
      await h.change(other.id, { monthlyRent: '1600' }, { from: '2027-03-15' });
      const months = ['2026-12-15', '2027-01-15', '2027-02-15'].map((day) => [day, null, 1500]);
      expect(await h.rent(other.id)).toEqual([...months, ['2027-03-15', null, 1600]]);
      await removeRentChange(h.organizationId, other.id, d('2027-03-15'), BY, { client, now });
      expect(await h.rent(other.id)).toEqual([...months, ['2027-03-15', null, 1500]]);
      // What has begun is no plan.
      await h.change(other.id, { monthlyRent: '1600' }, { from: '2027-03-15' });
      await expect(
        removeRentChange(h.organizationId, other.id, d('2027-03-15'), BY, {
          client,
          now: at('2027-03-15'),
        }),
      ).rejects.toThrow('This change is not planned any more.');
    }));

  it('moves the day rent is due, all along or from a month on', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease();
      await h.change(lease.id, { rentDueDay: 15 }, { from: '2027-03-01' });
      const turned = [DECEMBER, JANUARY, FEBRUARY, ['2027-03-01', null, 750]];
      expect(await h.rent(lease.id)).toEqual([...turned, ['2027-03-15', null, 1500]]);
      expect((await h.read(lease.id)).rentDueDay).toBe(15);
      expect(await h.said(lease.id)).toEqual([`${BY}: Due 1st → 15th from Mar 1, 2027`]);
      // The next month is asked for on the new day.
      await h.post(at('2027-04-02'));
      expect((await h.rent(lease.id)).at(-1)).toEqual(['2027-04-15', null, 1500]);

      // Taken over with its first month in the app: it still is, on its other day.
      const later = await h.lease({ chargedFrom: d('2027-02-01') });
      expect(await h.rent(later.id)).toEqual([FEBRUARY, MARCH]);
      await h.change(later.id, { rentDueDay: 10 });
      expect(await h.rent(later.id)).toEqual([
        ['2027-02-10', null, 1500],
        ['2027-03-10', null, 1500],
      ]);
      expect(iso((await h.read(later.id)).chargedFrom)).toBe('2027-02-10');

      // One whose first days are charged by the day has other first days then.
      const own = await h.begun({ startDate: d('2027-02-10'), endDate: d('2028-01-31') });
      await h.change(own.id, { rentDueDay: 20 });
      expect(await h.rent(own.id)).toEqual([
        ['2027-02-10', null, 483.87],
        ['2027-02-20', null, 1500],
        ['2027-03-20', null, 1500],
      ]);
      await expect(
        h.change(own.id, { rentDueDay: 1 }, { from: '2027-03-19' }),
      ).rejects.toMatchObject({ field: 'from', message: 'Choose a day.' });
      // Nor from a month that it doesn't run in.
      await expect(
        h.change(lease.id, { monthlyRent: '1600' }, { from: '2027-12-15' }),
      ).rejects.toMatchObject({ field: 'from', message: 'Choose a day.' });
    }));

  it('leaves a change by hand alone, or says which one is in the way', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease({ startDate: d('2026-12-15'), rentDueDay: 15 });
      const february = (await h.charges(lease.id)).find(
        ({ dueDate }) => iso(dueDate) === '2027-02-15',
      )!;
      const editor = { organizationId: h.organizationId, name: BY };
      await changeTo(client, editor, february.id, 120_000, { reason: 'Broken heating' });
      await h.change(lease.id, { monthlyRent: '1600' });
      const now = await client.charge.findUniqueOrThrow({ where: { id: february.id } });
      expect([Number(now.amount), Number(now.originalAmount)]).toEqual([1200, 1600]);
      await expect(
        h.change(lease.id, { rentDueDay: 1 }, { from: '2027-02-15' }),
      ).rejects.toMatchObject({
        field: 'rentDueDay',
        message: 'Rent from Feb 15, 2027 was changed by hand. Set it back first.',
      });
      // So can rent to come be, which they changed ahead.
      await client.lease.update({
        where: { id: lease.id },
        data: { comingRent: { [rentKey(lease.id, '2027-04')]: { amount: '0.00', payBy: null } } },
      });
      await expect(
        h.change(lease.id, { rentDueDay: 1 }, { from: '2027-04-15' }),
      ).rejects.toMatchObject({
        field: 'rentDueDay',
        message: 'Rent from Apr 15, 2027 was changed by hand. Set it back first.',
      });
      expect((await h.read(lease.id)).rentDueDay).toBe(15);
    }));

  it('makes nobody late for what was asked for later', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { organizationId } = h;
      await setLateFees(organizationId, true, { client, now: at('2026-12-01') });
      const paid = await h.lease();
      for (const month of ['2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01'])
        await h.pay(paid.id, '1500.00', month);
      const fees = async (leaseId: string) =>
        (await h.charges(leaseId))
          .filter(({ kind }) => kind === 'LATE_FEE')
          .map(({ dueDate, amount }) => [iso(dueDate), Number(amount)]);
      await addLateFees(organizationId, { client, now });
      expect(await fees(paid.id)).toEqual([]);
      await h.change(paid.id, { monthlyRent: '1600' }, { from: '2027-02-01' });
      await addLateFees(organizationId, { client, now });
      expect(await fees(paid.id)).toEqual([]);
      // April's rent is late like any other.
      await h.post(at('2027-04-01'));
      await addLateFees(organizationId, { client, now: at('2027-04-10') });
      expect(await fees(paid.id)).toEqual([['2027-04-07', 75]]);

      // A fee for rent that isn't due before the 15th by now goes away again.
      const owes = await h.lease({ startDate: d('2027-03-01') });
      await addLateFees(organizationId, { client, now });
      expect(await fees(owes.id)).toEqual([['2027-03-07', 75]]);
      await h.change(owes.id, { rentDueDay: 15 });
      expect(await fees(owes.id)).toEqual([]);
      // Another fee or more time only count from now on.
      const other = await h.lease({ startDate: d('2027-03-01') });
      await addLateFees(organizationId, { client, now });
      await h.change(other.id, { lateFee: '50', graceDays: 3 });
      expect(await fees(other.id)).toEqual([['2027-03-07', 75]]);
      expect(await h.said(other.id)).toEqual([
        `${BY}: Late fee $75 → $50 · Late after 5 days → 3 days`,
      ]);
    }));

  it('says what a change does to what is owed today', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease();
      const ask = (terms: TermsUpdate, from: string | null = null) =>
        h.change(id, terms, { from, confirmed: false });
      const owes = async (terms: TermsUpdate, from?: string) => {
        const error = await ask(terms, from ?? null).then(
          () => null,
          (thrown: unknown) => thrown,
        );
        expect(error).toBeInstanceOf(OwedChanges);
        const { before, after } = error as OwedChanges;
        return [before, after].map((cents) => cents / 100);
      };
      expect(await owes({ monthlyRent: '1600' })).toEqual([6000, 6400]);
      expect(await owes({ monthlyRent: '1600' }, '2027-02-01')).toEqual([6000, 6200]);
      for (const month of ['2026-12-01', '2027-01-01', '2027-02-01', '2027-03-01'])
        await h.pay(id, '1500.00', month);
      // Below zero it is their credit.
      expect(await owes({ monthlyRent: '1400' }, '2027-03-01')).toEqual([0, -100]);
      expect(await owes({ endDate: d('2027-12-31'), monthlyRent: '1501' })).toEqual([0, 4]);
      // Nothing of it was saved.
      expect(await h.rent(id)).toEqual(YEAR);
      expect(Number((await h.read(id)).monthlyRent)).toBe(1500);
      expect(await h.said(id)).toEqual([]);
      // What does nothing today needs no asking.
      await ask({ monthlyRent: '1600' }, '2027-05-01');
      await ask({ lateFee: '50', endDate: d('2027-12-31') });
      expect(await h.said(id)).toHaveLength(2);
      await h.change(id, { monthlyRent: '1400' }, { from: '2027-03-01', confirmed: true });
      expect((await h.rent(id)).at(-1)).toEqual(['2027-03-01', null, 1400]);
    }));

  it('keeps the signatures or asks for new ones, as whoever saves it says', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const signed = await h.lease();
      const stands = await h.signs(signed);
      const { id } = signed;
      const ask = { signatures: 'ask' } as const;
      await expect(h.change(id, { lateFee: '50' }, ask)).rejects.toMatchObject({
        field: 'signatures',
        message: 'Choose one.',
      });
      expect(await stands()).toEqual(['SIGNED', 'stands']);
      await h.change(id, { lateFee: '50', term: 'FIXED_THEN_MONTHLY' }, { signatures: 'keep' });
      expect(await stands()).toEqual(['SIGNED', 'stands']);
      expect(Number((await h.read(id)).lateFee)).toBe(50);
      // Rent for later leaves today's lease as it was signed.
      await h.change(id, { monthlyRent: '1600' }, { ...ask, from: '2027-05-01' });
      await h.change(id, { monthlyRent: '1650' }, { signatures: 'again', from: '2027-06-01' });
      expect(await stands()).toEqual(['SIGNED', 'stands']);
      await expect(
        h.change(id, { monthlyRent: '1600' }, { ...ask, from: '2027-02-01' }),
      ).rejects.toMatchObject({ field: 'signatures' });
      await h.change(id, { term: 'FIXED' }, { signatures: 'again' });
      expect(await stands()).toEqual(['NOT_SENT', 'superseded']);
      expect((await h.read(id)).signedAt).toBeNull();
      const until = 'Nov 30, 2027';
      expect(await h.said(id)).toEqual([
        `${BY}: Ends ${until} → ${until}, then month to month · Late fee $75 → $50 · Signatures kept`,
        `${BY}: Rent $1,500 → $1,600 from May 1, 2027`,
        `${BY}: Rent $1,500 → $1,650 from Jun 1, 2027`,
        `${BY}: Ends ${until}, then month to month → ${until} · To be signed again`,
      ]);

      // The setting ends with the change it was made for.
      const other = await h.lease();
      const holds = await h.signs(other);
      await h.change(other.id, { graceDays: 3 }, { signatures: 'keep' });
      await client.lease.update({ where: { id: other.id }, data: { graceDays: 4 } });
      expect(await holds()).toEqual(['NOT_SENT', 'superseded']);
      // With nothing on record there is nothing to be signed again, and nobody is asked.
      const marked = await h.lease({ eSignStatus: 'SIGNED' });
      await h.change(marked.id, { monthlyRent: '1600' }, ask);
      expect((await h.read(marked.id)).eSignStatus).toBe('SIGNED');
      expect(await h.said(marked.id)).toEqual([`${BY}: Rent $1,500 → $1,600`]);
    }));

  it('goes on from month to month, or ends after all', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const lease = await h.lease({ endDate: d('2027-01-31') });
      expect(await h.rent(lease.id)).toEqual([DECEMBER, JANUARY]);
      const onward = { term: 'FIXED_THEN_MONTHLY' } as const;
      await expect(h.change(lease.id, onward, { confirmed: false })).rejects.toMatchObject({
        before: 300_000,
        after: 600_000,
      });
      await h.change(lease.id, onward);
      expect(await h.rent(lease.id)).toEqual(YEAR);
      await h.change(lease.id, { term: 'FIXED' });
      expect(await h.rent(lease.id)).toEqual([DECEMBER, JANUARY]);
      await h.change(lease.id, { term: 'MONTHLY' });
      expect(await h.rent(lease.id)).toEqual(YEAR);
      expect(await h.read(lease.id)).toMatchObject({ endDate: d('2026-12-31'), term: 'MONTHLY' });
      // The day it is stored with only closed its first month.
      for (const ends of [{ term: 'FIXED' }, { term: 'FIXED', endDate: null }] as const)
        await expect(h.change(lease.id, ends)).rejects.toMatchObject({
          field: 'endDate',
          message: 'Enter the last day.',
        });
      await h.change(lease.id, { term: 'FIXED', endDate: d('2027-11-30') });
      expect(await h.rent(lease.id)).toEqual(YEAR);
      expect(await h.said(lease.id)).toEqual([
        `${BY}: Ends Jan 31, 2027 → Jan 31, 2027, then month to month`,
        `${BY}: Ends Jan 31, 2027, then month to month → Jan 31, 2027`,
        `${BY}: Ends Jan 31, 2027 → month to month`,
        `${BY}: Ends month to month → Nov 30, 2027`,
      ]);
    }));

  it('charges from month to month since the day somebody chose, while that is after its end', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const begins = async () => {
        const lease = await h.lease({ endDate: d('2026-12-31') });
        await chargeFrom(h.organizationId, lease.id, '2027-03-01', BY, { client, now });
        expect(await h.rent(lease.id)).toEqual([DECEMBER, MARCH]);
        return lease.id;
      };
      const from = async (id: string) => iso((await h.read(id)).monthlyFrom);
      const id = await begins();
      expect(await from(id)).toBe('2027-03-01');
      // It ended a month later: January is charged, and February still isn't.
      await h.change(id, { endDate: d('2027-01-31') });
      expect([await from(id), await h.rent(id)]).toEqual([
        '2027-03-01',
        [DECEMBER, JANUARY, MARCH],
      ]);
      await h.change(id, { rentDueDay: 5 });
      expect(await from(id)).toBe('2027-03-05');
      await h.change(id, { rentDueDay: 1 });
      // Once the end date is past it, or the lease goes on by other rules, the day means nothing.
      await h.change(id, { endDate: d('2027-03-31') });
      expect([await from(id), await h.rent(id)]).toEqual([null, YEAR]);
      const other = await begins();
      await h.change(other, { term: 'MONTHLY' });
      expect([await from(other), await h.rent(other)]).toEqual([null, YEAR]);
    }));

  it('charges the first and the last month by the day, or not', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.begun({ startDate: d('2027-01-16'), endDate: d('2027-03-15') });
      const both = [['2027-01-16', null, 774.19], FEBRUARY, ['2027-03-01', '2027-03-15', 725.81]];
      expect(await h.rent(id)).toEqual(both);
      await h.change(id, { prorateFirstMonth: false, prorateLastMonth: false });
      expect(await h.rent(id)).toEqual([FEBRUARY, MARCH]);
      await h.change(id, { prorateFirstMonth: true, prorateLastMonth: true });
      expect(await h.rent(id)).toEqual(both);
      const words = (one: string, other: string) =>
        `${BY}: First month ${one} → ${other} · Last month ${one} → ${other}`;
      expect(await h.said(id)).toEqual([
        words('prorated', 'not prorated'),
        words('not prorated', 'prorated'),
      ]);
    }));

  it('begins on another day, with the rent of that day', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease();
      await h.change(id, { monthlyRent: '1600' }, { from: '2027-02-01' });
      await h.change(id, { startDate: d('2027-01-16') });
      expect(await h.rent(id)).toEqual([
        ['2027-01-16', null, 774.19],
        ['2027-02-01', null, 1600],
        ['2027-03-01', null, 1600],
      ]);
      expect((await h.read(id)).rentSteps).toEqual([
        { from: '2027-01-16', rent: '1500.00', dueDay: 1 },
        { from: '2027-02-01', rent: '1600.00', dueDay: 1 },
      ]);
      // After the change there is only what came of it.
      await h.change(id, { startDate: d('2027-02-16') });
      expect((await h.read(id)).rentSteps).toBeNull();
      expect(await h.rent(id)).toEqual([
        ['2027-02-16', null, 742.86],
        ['2027-03-01', null, 1600],
      ]);
      expect((await h.said(id)).at(-1)).toBe(`${BY}: Starts Jan 16, 2027 → Feb 16, 2027`);
    }));

  it('asks for another deposit or fee, and never twice', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.begun({ moveInFee: '100', petDeposit: '200' });
      const day = '2027-01-01';
      const first = [
        ['deposit', 1000, day],
        ['move-in-fee', 100, day],
        ['pet-deposit', 200, day],
      ];
      const sorted = async () => (await h.setup(id)).toSorted(([a], [b]) => (a! < b! ? -1 : 1));
      expect(await sorted()).toEqual(first);
      // Nobody has paid it: the same charge asks for more, or less.
      await h.change(id, { deposit: '1200', petDeposit: '150', moveInFee: '0' });
      expect(await sorted()).toEqual([
        ['deposit', 1200, day],
        ['pet-deposit', 150, day],
      ]);
      expect(await h.said(id)).toEqual([
        `${BY}: Deposit $1,000 → $1,200 · Pet deposit $200 → $150 · Move-in fee $100 → none`,
      ]);
      // Paid, and due long ago: what is added is asked for from today on.
      await h.pay(id, '2850.00', '2027-01-01');
      await h.change(id, { deposit: '1300', moveInFee: '80' });
      const today = '2027-03-10';
      expect(await sorted()).toEqual([
        ['deposit', 1200, day],
        [`deposit:${today}`, 100, today],
        ['move-in-fee', 80, today],
        ['pet-deposit', 150, day],
      ]);
      await h.change(id, { deposit: '1500' });
      expect((await sorted())[1]).toEqual([`deposit:${today}`, 300, today]);
      // It comes off in the same order, and what is paid stays paid.
      await h.change(id, { deposit: '1100' });
      expect(await sorted()).toEqual([
        ['deposit', 1100, day],
        ['move-in-fee', 80, today],
        ['pet-deposit', 150, day],
      ]);
      await h.change(id, { deposit: '0', petDeposit: '0' });
      expect(await sorted()).toEqual([['move-in-fee', 80, today]]);
      // Its first day is another one: only what is due with it moves.
      await h.change(id, { deposit: '500' });
      expect(await sorted()).toEqual([
        ['deposit', 500, today],
        ['move-in-fee', 80, today],
      ]);
    }));

  it('leaves a deposit that was changed by hand or is settled, and moves with the start', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const ahead = await h.begun({ startDate: d('2027-04-01'), endDate: d('2028-03-31') });
      await h.change(ahead.id, { petDeposit: '250' });
      expect(await h.setup(ahead.id)).toEqual(
        expect.arrayContaining([
          ['deposit', 1000, '2027-04-01'],
          ['pet-deposit', 250, '2027-04-01'],
        ]),
      );
      await h.change(ahead.id, { startDate: d('2027-04-05'), petDeposit: '300' });
      expect((await h.setup(ahead.id)).map(([, amount, day]) => [amount, day]).sort()).toEqual([
        [1000, '2027-04-05'],
        [300, '2027-04-05'],
      ]);

      const { id } = await h.begun({});
      const deposit = { leaseId: id, description: `setup:deposit:${id}` };
      await client.charge.updateMany({
        where: deposit,
        data: { amount: '800', originalAmount: '1000' },
      });
      await h.change(id, { deposit: '900' });
      expect(await h.setup(id)).toEqual([['deposit', 800, '2027-01-01', 'was 900']]);
      await h.change(id, { deposit: '800' });
      expect(await h.setup(id)).toEqual([['deposit', 800, '2027-01-01']]);

      // What a statement that was sent has settled is not asked for again.
      const statement = await client.depositReturn.create({
        data: {
          ...{ organizationId: h.organizationId, leaseId: id, statement: {} },
          ...{ sentAt: now, sentBy: BY, settledOn: d('2027-03-10') },
        },
      });
      await client.charge.updateMany({ where: deposit, data: { depositReturnId: statement.id } });
      const amounts = async () => {
        const row = await h.read(id);
        return [Number(row.deposit), Number(row.lateFee)];
      };
      await expect(h.change(id, { deposit: '900', lateFee: '50' })).rejects.toMatchObject({
        message: 'This deposit is settled.',
        field: 'deposit',
      });
      expect(await amounts()).toEqual([800, 75]);
      expect(await h.setup(id)).toEqual([['deposit', 800, '2027-01-01']]);
      // Anything else can still be put right.
      await h.change(id, { lateFee: '50' });
      expect(await amounts()).toEqual([800, 50]);
    }));

  it('asks a renewal for what is not held already', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const own = await h.begun({ endDate: d('2027-05-31') });
      const next = await createLease(
        h.organizationId,
        own.unitId,
        own.tenantId,
        {
          ...{ startDate: d('2027-06-01'), endDate: d('2028-05-31'), monthlyRent: '1500.00' },
          ...{ deposit: '1300.00', lateFee: '0', graceDays: 5 },
        },
        'DRAFT',
        client,
      );
      await client.leaseDraft.create({
        data: {
          ...{ organizationId: h.organizationId, leaseId: next.id },
          data: { draft: null, renewId: own.id },
        },
      });
      await client.lease.update({ where: { id: next.id }, data: { status: 'ACTIVE' } });
      const key = `setup:deposit:${next.id}`;
      await client.charge.create({
        data: {
          ...{ organizationId: h.organizationId, leaseId: next.id, kind: 'DEPOSIT' },
          ...{ amount: '300', dueDate: d('2027-06-01'), description: key },
        },
      });
      await h.change(own.id, { deposit: '1100' });
      expect(await h.setup(next.id)).toEqual([['deposit', 200, '2027-06-01']]);
      await h.change(own.id, { deposit: '1400' });
      expect(await h.setup(next.id)).toEqual([]);
      await h.change(own.id, { deposit: '1000' });
      expect(await h.setup(next.id)).toEqual([['deposit', 300, '2027-06-01']]);
      // Its own deposit counts beyond that.
      await h.change(next.id, { deposit: '1350' });
      expect(await h.setup(next.id)).toEqual([['deposit', 350, '2027-06-01']]);
    }));

  it('begins what was planned on its day, by itself', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const own = { organizationId: h.organizationId };
      const begin = (day: string, whose: { organizationId?: string } = own) =>
        beginRentChanges({ ...whose, client, now: at(day) });
      const says = async (id: string) => {
        const { monthlyRent, rentDueDay } = await h.read(id);
        return [Number(monthlyRent), rentDueDay];
      };
      const [closed, plain, signed, sent] = [
        await h.lease(),
        await h.lease(),
        await h.lease(),
        await h.lease(),
      ];
      const byHand = await h.lease({ eSignStatus: 'SIGNED_ELSEWHERE' });
      const holds = await h.signs(signed);
      const all = [closed, plain, signed, sent, byHand];
      for (const { id } of all) {
        await h.change(id, { monthlyRent: '1600', rentDueDay: 5 }, { from: '2027-05-01' });
        await h.change(id, { monthlyRent: '1700' }, { from: '2027-07-05' });
      }
      const { stands } = await h.sends(sent);
      const other = await landlord(client);
      const theirs = await other.lease();
      await other.change(theirs.id, { monthlyRent: '1600' }, { from: '2027-04-01' });

      await begin('2027-04-30');
      for (const { id } of all) expect(await says(id)).toEqual([1500, 1]);
      expect(await stands()).toEqual(['SENT', 'stands']);

      // One that can't change doesn't stop the others. It is tried again.
      const status = async (is: 'ARCHIVED' | 'OCCUPIED') =>
        client.unit.update({ where: { id: closed.unitId }, data: { status: is } });
      await status('ARCHIVED');
      const trouble = vi.spyOn(console, 'error').mockImplementation(() => {});
      await begin('2027-05-01');
      expect(trouble).toHaveBeenCalledOnce();
      trouble.mockRestore();
      expect(await says(closed.id)).toEqual([1500, 1]);
      for (const { id } of all.slice(1)) expect(await says(id)).toEqual([1600, 5]);
      await status('OCCUPIED');
      await begin('2027-05-01');
      expect(await says(closed.id)).toEqual([1600, 5]);
      // Whoever signed knew of it. What is still to be signed names another rent.
      expect(await holds()).toEqual(['SIGNED', 'stands']);
      expect((await h.read(byHand.id)).eSignStatus).toBe('SIGNED_ELSEWHERE');
      expect(await stands()).toEqual(['NOT_SENT', 'superseded']);
      expect(Number((await other.read(theirs.id)).monthlyRent)).toBe(1500);

      const before = await h.read(plain.id);
      await begin('2027-06-30');
      expect(await h.read(plain.id)).toEqual(before);
      // Without a name, it is everybody's turn.
      await begin('2027-07-05', {});
      for (const { id } of all) expect(await says(id)).toEqual([1700, 5]);
      expect(Number((await other.read(theirs.id)).monthlyRent)).toBe(1600);
      // Rent went by its days all along, whenever that ran.
      await h.post(at('2027-05-02'));
      await h.post(at('2027-07-10'));
      expect((await h.rent(plain.id)).slice(4)).toEqual([
        // The four days up to the first new due day.
        ['2027-05-01', null, 213.33],
        ['2027-05-05', null, 1600],
        ['2027-07-05', null, 1700],
      ]);
    }));

  it('says what is in the way beside the day that moves', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const first = await h.lease({ endDate: d('2027-06-30') });
      const next = await h.lease({
        ...{ unitId: first.unitId, tenantId: await h.tenant() },
        ...{ startDate: d('2027-07-01'), endDate: d('2028-06-30') },
      });
      const message = 'This unit already has an active lease during those dates.';
      const refused = (id: string, terms: TermsUpdate) =>
        h.change(id, terms).then(
          () => 'saved',
          ({ field, message: says }) => [field, says],
        );
      expect(await refused(first.id, { endDate: d('2027-07-31') })).toEqual(['endDate', message]);
      expect(await refused(next.id, { startDate: d('2027-06-15') })).toEqual([
        'startDate',
        message,
      ]);
      expect(await refused(first.id, { endDate: d('2026-11-30') })).toEqual([
        'endDate',
        'This is before it starts.',
      ]);
      expect(await refused(first.id, { endDate: d('2027-05-31') })).toBe('saved');
    }));

  it('says who else lives there, but nobody twice', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const { id } = await h.lease();
      await h.change(id, { occupants: ' Mia Rivera, 6 ' });
      expect((await h.read(id)).occupants).toBe('Mia Rivera, 6');
      await expect(h.change(id, { occupants: 'alex rivera' })).rejects.toMatchObject({
        field: 'occupants',
        message: 'alex rivera is already a tenant.',
      });
      await h.change(id, { occupants: '' });
      expect((await h.read(id)).occupants).toBeNull();
      expect(await h.said(id)).toEqual([
        `${BY}: Occupants none → Mia Rivera, 6`,
        `${BY}: Occupants Mia Rivera, 6 → none`,
      ]);
      // Nothing changed, so nothing is said.
      await h.change(id, { occupants: null, monthlyRent: '1500.00', graceDays: 5, lateFee: '75' });
      expect(await h.said(id)).toHaveLength(2);
    }));

  it('changes a draft as a whole, and nothing that is over', () =>
    rolledBack(prisma, async (client) => {
      const h = await landlord(client);
      const draft = await h.lease({ status: 'DRAFT' });
      await h.change(draft.id, { monthlyRent: '1600', rentDueDay: 5 }, { from: '2027-02-01' });
      expect(await h.read(draft.id)).toMatchObject({ rentSteps: null, rentDueDay: 5 });
      expect(await h.said(draft.id)).toEqual([]);
      expect(await h.charges(draft.id)).toEqual([]);
      const over = await h.lease();
      await terminateLease(h.organizationId, over.id, client, now);
      await expect(h.change(over.id, { lateFee: '50' })).rejects.toThrow(
        'Only draft or active lease terms can be edited.',
      );
      const other = await createLandlord(client, now);
      await expect(
        updateLeaseTerms(other.organizationId, over.id, { lateFee: '50' }, client, now),
      ).rejects.toThrow('Lease not found.');
    }));
});
