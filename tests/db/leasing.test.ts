import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { connect } from '@/lib/db/connect';
import { chooseApplicant, saveRules } from '@/lib/leasing/applicants';
import { loadLeasing } from '@/lib/leasing/load';
import { rowOf } from '@/lib/leasing/steps';
import { recordReport } from '@/lib/screening/review';
import { manager } from '../support/team';
import { createLandlord, d } from './landlord';
import { rolledBack } from './rolled-back';

/** How far homes and leases are, on a day in December. */
const now = new Date('2026-12-24T15:00:00.000Z');

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('leasing (PostgreSQL)', () => {
  const prisma = connect();
  afterAll(() => prisma.$disconnect());

  const test = (
    run: (
      at: Awaited<ReturnType<typeof createLandlord>> & {
        client: PrismaClient;
        load: (asked?: string, on?: Date) => ReturnType<typeof loadLeasing>;
        /** One home's row, or undefined where it isn't on the page. */
        row: (
          unitId: string,
          asked?: string,
          on?: Date,
        ) => Promise<ReturnType<typeof rowOf> | undefined>;
        apply: (unitId: string, name: string, on: string, more?: object) => Promise<string>;
      },
    ) => Promise<void>,
  ) =>
    rolledBack(prisma, async (client) => {
      const landlord = await createLandlord(client, now);
      const { organizationId } = landlord;
      const load = (asked?: string, on = now) =>
        loadLeasing(manager(organizationId), on, { client, asked });
      const row = async (unitId: string, asked?: string, on = now) => {
        const { openings, today } = await load(asked, on);
        const opening = openings.find(({ home }) => home.id === unitId);
        return opening && rowOf(opening, today);
      };
      const apply = async (unitId: string, applicantName: string, on: string, more = {}) =>
        (
          await client.application.create({
            data: {
              organizationId,
              unitId,
              applicantName,
              applicantEmail: `${applicantName.replace(' ', '.').toLowerCase()}@example.test`,
              appliedAt: d(on),
              ...more,
            },
          })
        ).id;
      await run({ ...landlord, client, load, row, apply });
    });

  it('takes a vacant home from its listing to the day somebody moves in', () =>
    test(async ({ organizationId, client, home, tenant, lease, load, row, apply }) => {
      const unitId = await home();
      await client.unit.update({ where: { id: unitId }, data: { listedRent: '2300.00' } });
      expect(await row(unitId)).toMatchObject({
        at: 0,
        text: 'Vacant',
        who: '$2,300 a month',
        mark: 'vacant',
        act: { kind: 'list' },
        opening: { group: 'fill', askCents: 230_000, free: null, before: null, listing: null },
      });
      const old = await lease({
        unitId,
        startDate: d('2025-12-01'),
        endDate: d('2026-11-30'),
        term: 'FIXED',
        status: 'ENDED',
        moveOutDate: d('2026-11-30'),
      });
      await apply(unitId, 'Old Tenant', '2025-11-02', { status: 'APPROVED' });
      expect(await row(unitId)).toMatchObject({
        at: 0,
        text: 'Since Dec 1',
        opening: { free: '2026-12-01', before: old.id, applicants: [] },
      });

      await client.applicationInvitation.create({
        data: {
          organizationId,
          unitId,
          applicantName: 'Mei Lin',
          applicantEmail: 'mei@example.test',
          tokenHash: `hash-${unitId}`,
          tokenCipher: 'x',
          createdBy: 'manager',
          requestKey: `key-${unitId}`,
          expiresAt: d('2027-01-01'),
          createdAt: d('2026-12-20'),
        },
      });
      expect(await row(unitId)).toMatchObject({
        text: '1 invited',
        opening: { invited: [{ name: 'Mei Lin', state: 'unsent', sent: null }] },
      });

      const elena = await apply(unitId, 'Elena Vargas', '2026-12-18', {
        moveInDate: d('2027-01-15'),
      });
      const tom = await apply(unitId, 'Tom Ashby', '2026-12-19', { monthlyIncome: '6000' });
      await apply(unitId, 'Said No', '2026-12-19', { status: 'DECLINED' });
      const actor = { role: 'MANAGER', organizationId, subjectId: 'manager' } as const;
      await recordReport(
        actor,
        elena,
        { income: '7820.00', credit: 742, background: 'clear', evictions: null, agreed: true },
        { client, now },
      );
      expect(await row(unitId)).toMatchObject({
        at: 1,
        text: '2 applicants',
        act: { kind: 'compare', label: 'Compare' },
        opening: {
          applicants: [
            {
              name: 'Elena Vargas',
              stage: 'ready',
              incomeCents: 782_000,
              credit: 742,
              background: 'clear',
              evictions: null,
              movesIn: '2027-01-15',
              applied: '2026-12-18',
              chosen: null,
            },
            { name: 'Tom Ashby', stage: 'awaiting-consent', screens: false, credit: null },
          ],
        },
      });
      await chooseApplicant(actor, elena, true, { client, now });
      expect(await row(unitId)).toMatchObject({
        at: 2,
        text: 'Today',
        who: 'Elena Vargas',
        act: { kind: 'write' },
      });

      const next = await lease({
        unitId,
        tenantId: await tenant('Elena Vargas'),
        startDate: d('2027-01-15'),
        endDate: d('2028-01-31'),
        term: 'FIXED',
        monthlyRent: '2300.00',
        status: 'DRAFT',
        eSignStatus: 'NOT_SENT',
      });
      await client.leaseDraft.create({ data: { organizationId, leaseId: next.id, data: {} } });
      expect(await row(unitId)).toMatchObject({
        at: 3,
        text: 'Draft',
        who: 'Elena Vargas',
        act: { kind: 'link', href: `/leases/new?draft=${next.id}` },
      });
      const now_ = async (data: object) => {
        await client.lease.update({ where: { id: next.id }, data });
        return row(unitId);
      };
      expect(await now_({ status: 'ACTIVE' })).toMatchObject({ at: 3, text: 'Not sent' });
      expect(await now_({ eSignStatus: 'SENT' })).toMatchObject({
        at: 3,
        text: 'Sent',
        act: { href: `/leases/${next.id}` },
      });
      expect(await now_({ eSignStatus: 'DECLINED' })).toMatchObject({ at: 3, text: 'Declined' });
      // The home is gone, and Tom still waits for an answer.
      expect(await now_({ eSignStatus: 'SIGNED', signedAt: d('2026-12-22') })).toMatchObject({
        at: 4,
        text: 'Jan 15',
        status: 'Moves in Jan 15',
        mark: 'paid',
        act: { kind: 'decline', label: 'Decline' },
        opening: {
          applicants: [{ name: 'Elena Vargas' }],
          home: { leftOver: { people: [{ id: tom, name: 'Tom Ashby' }], since: '2026-12-22' } },
        },
      });
      expect((await load()).any).toBe(true);
      // It stays on the page until he has one, also once they have moved in.
      const later = d('2027-01-20');
      expect(await row(unitId, undefined, later)).toMatchObject({
        at: 4,
        status: 'Moved in Jan 15',
        act: { kind: 'decline' },
        opening: {
          ...{ group: 'fill', before: null, applicants: [] },
          paper: { id: next.id, state: 'signed' },
          home: { leftOver: { people: [{ name: 'Tom Ashby' }] } },
        },
      });
      await client.application.update({ where: { id: tom }, data: { status: 'DECLINED' } });
      expect(await row(unitId)).toMatchObject({ at: 4, act: null });
      expect(await row(unitId, undefined, later)).toBeUndefined();
    }));

  it('asks about those who wait for a home that was let to somebody else before', () =>
    test(async ({ lease, row, apply }) => {
      const { unitId, id } = await lease({
        startDate: d('2026-12-15'),
        endDate: d('2027-12-31'),
        term: 'FIXED',
        signedAt: d('2026-12-10'),
      });
      await apply(unitId, 'Tom Ashby', '2026-12-01');
      // He comes too late for it, but may want it after them.
      await apply(unitId, 'Mei Lin', '2026-12-20');
      expect(await row(unitId)).toMatchObject({
        at: 4,
        status: 'Moved in Dec 15',
        act: { kind: 'decline' },
        opening: {
          paper: { id },
          applicants: [{ name: 'Mei Lin' }],
          home: { applicants: 1, leftOver: { people: [{ name: 'Tom Ashby' }] } },
        },
      });
    }));

  it('takes a lease from its last months to the next one', () =>
    test(async ({ organizationId, client, tenant, lease, load, row }) => {
      const naomi = await tenant('Naomi Ito');
      const { id, unitId } = await lease({
        tenantId: naomi,
        startDate: d('2026-03-01'),
        endDate: d('2027-02-28'),
        term: 'FIXED',
        monthlyRent: '1420.00',
      });
      const later = await lease({
        startDate: d('2026-07-01'),
        endDate: d('2027-06-30'),
        term: 'FIXED',
      });
      expect((await load()).openings.map(({ home }) => home.id)).toEqual([unitId]);
      // A home somebody asks for is there all the same.
      expect(await row(later.unitId, later.unitId)).toMatchObject({ at: 0, text: 'Jun 30' });
      expect(await row(unitId)).toMatchObject({
        at: 0,
        text: 'Feb 28',
        status: 'Ends Feb 28',
        who: 'Naomi Ito',
        act: { kind: 'offer', label: 'Offer' },
        opening: { group: 'renew', askCents: 142_000, before: id, paper: null },
      });

      const offer = await client.renewalOffer.create({
        data: {
          organizationId,
          leaseId: id,
          monthlyRent: '1465.00',
          endDate: d('2028-02-29'),
          sentAt: now,
          sentById: 'manager',
        },
      });
      expect(await row(unitId)).toMatchObject({ at: 1, text: 'Today', act: { kind: 'remind' } });
      await client.renewalOffer.update({
        where: { id: offer.id },
        data: { answer: 'AGREED', answeredAt: now, answeredById: 'login' },
      });
      expect(await row(unitId)).toMatchObject({
        at: 2,
        act: { kind: 'link', label: 'Write lease', href: `/leases/new?renew=${id}` },
      });
      await lease({
        unitId,
        tenantId: naomi,
        startDate: d('2027-03-01'),
        endDate: d('2028-02-29'),
        term: 'FIXED',
        monthlyRent: '1465.00',
      });
      expect(await row(unitId)).toMatchObject({
        at: 4,
        text: 'To Feb 2028',
        status: 'Renewed',
        opening: { group: 'renew', paper: { rentCents: 146_500, state: 'signed' } },
      });
    }));

  it('finds new tenants for a home whose tenants leave', () =>
    test(async ({ client, lease, row, apply }) => {
      const { unitId, id } = await lease({
        startDate: d('2026-03-01'),
        endDate: d('2027-02-28'),
        term: 'FIXED',
        moveOutDate: d('2027-01-31'),
        noticeGivenAt: d('2026-12-01'),
      });
      await apply(unitId, 'Elena Vargas', '2026-12-18');
      expect(await row(unitId)).toMatchObject({
        at: 1,
        mark: 'ends',
        act: { kind: 'compare', label: 'Review' },
        opening: { group: 'fill', free: '2027-02-01', before: id },
      });
      await client.application.deleteMany({ where: { unitId } });
      expect(await row(unitId)).toMatchObject({ at: 0, text: 'From Feb 1', status: 'Free Feb 1' });
    }));

  it('keeps the rules everybody is measured by', () =>
    test(async ({ organizationId, client, load }) => {
      expect((await load()).rules).toEqual({ incomeTimes: null, credit: null });
      await saveRules(organizationId, { incomeTimes: 3, credit: 650 }, client);
      expect((await load()).rules).toEqual({ incomeTimes: 3, credit: 650 });
      for (const [rules, field] of [
        [{ incomeTimes: 0, credit: null }, 'income'],
        [{ incomeTimes: Number.NaN, credit: null }, 'income'],
        [{ incomeTimes: null, credit: 200 }, 'credit'],
      ] as const)
        await expect(saveRules(organizationId, rules, client)).rejects.toMatchObject({ field });
      await saveRules(organizationId, { incomeTimes: null, credit: null }, client);
      expect((await load()).rules).toEqual({ incomeTimes: null, credit: null });
    }));

  it('says why nobody can be invited', () =>
    test(async ({ load }) => {
      vi.stubEnv('ROCKETRENTAL_SANDBOX', 'false');
      vi.stubEnv('APPLICATIONS_PUBLIC_ORIGIN', '');
      expect((await load()).noInvites).toBe('Links to apply aren’t set up on this server.');
      vi.stubEnv('APPLICATIONS_PUBLIC_ORIGIN', 'https://apply.example.test');
      vi.stubEnv('APPLICATIONS_INVITATION_SECRET', 'a-secret-of-at-least-thirty-two-characters');
      expect((await load()).noInvites).toBe('');
      vi.unstubAllEnvs();
    }));
});
