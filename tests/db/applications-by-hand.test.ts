import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import {
  addApplication,
  changeApplication,
  reopenApplication,
  withdrawApplication,
} from '@/lib/applications/change';
import { parseApplication } from '@/lib/applications/fields';
import { homesToLet } from '@/lib/applications/homes';
import { FROM_LISTING } from '@/lib/applications/invitation-policy';
import { promoteApplication } from '@/lib/applications/promotion';
import { deleteApplication, loadApplicationRemoval } from '@/lib/applications/removal';
import { connect } from '@/lib/db/connect';
import { loadHomes } from '@/lib/homes/load';
import { allHomes } from '@/lib/homes/look';
import { chooseApplicant, saveRules } from '@/lib/leasing/applicants';
import { loadLeasing } from '@/lib/leasing/load';
import type { OpenChannel } from '@/lib/mail/channel';
import type { ReminderTransport } from '@/lib/notifications/reminder-transport';
import { decline, declining, letterKey, letterTo, sendLetter } from '@/lib/screening/decline';
import { canOrderReport, orderReport, recordReport, removeReport } from '@/lib/screening/review';
import { MockScreeningProvider } from '@/lib/providers/mock';
import { manager } from '../support/team';
import { applied } from './applied';
import { d } from './landlord';
import { namedIn } from './named-in';
import { keepsGoing, rolledBack } from './rolled-back';
import { inside, whileOpen } from './while-open';

/** What a landlord enters, puts right, takes back and deletes about somebody who wants a home. */

const now = new Date('2026-12-28T15:00:00.000Z');
const minutes = (n: number) => new Date(now.getTime() + n * 60_000);
const GONE = { message: 'This application is gone. Reload the page.' };
const DECIDED = { message: 'This application has been decided already.' };

/** As the form of the office sends it. */
function typed(given: Record<string, string>) {
  const data = new FormData();
  for (const [name, value] of Object.entries({ appliedOn: '2026-12-20', ...given }))
    data.append(name, value);
  const parsed = parseApplication(data, now);
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
  return parsed.data;
}

async function office(client: PrismaClient) {
  const h = await applied(client, now);
  const { organizationId, actor } = h;
  const sender = {
    ...{ organizationId, subjectId: 'manager' },
    ...{ name: 'Morgan Manager', email: 'morgan@example.test' },
  };
  const send = vi.fn<ReminderTransport['send']>(async () => ({ status: 'ACCEPTED' }));
  const channel: OpenChannel = {
    ...{ mode: 'live', origin: 'https://homes.example.test' },
    transport: { name: 'smtp', send },
  };
  const facts = (over: Record<string, string> = {}) =>
    typed({ name: 'Elena Vargas', home: h.unit.id, ...over });
  const told = (reasons: Record<string, string>) => {
    const data = new FormData();
    for (const [name, value] of Object.entries(reasons)) data.append(name, value);
    return data;
  };
  return {
    ...h,
    ...{ client, sender, send, channel, facts },
    sent: () => send.mock.calls.map(([message]) => message),
    add: (over: Record<string, string> = {}) =>
      addApplication(organizationId, facts(over), { client }),
    change: (id: string, over: Record<string, string> = {}) =>
      changeApplication(organizationId, id, facts(over), { client, now }),
    withdraw: (id: string, at = now) => withdrawApplication(actor, id, { client, now: at }),
    reopen: (id: string) => reopenApplication(organizationId, id, { client }),
    removal: (id: string) => loadApplicationRemoval(organizationId, id, client),
    remove: (id: string, named: string[] = []) =>
      deleteApplication(organizationId, id, named, { client, now }),
    decline: (id: string, email = true, at = now) =>
      decline(sender, [id], told({ reason: 'date', ...(email && { email: 'on' }) }), channel, {
        ...{ client, now: at },
      }),
    letter: async (id: string) => letterTo(organizationId, await h.see(id), client),
    mails: () =>
      client.emailDelivery.findMany({ where: { organizationId }, orderBy: { sentAt: 'asc' } }),
    group: async (...ids: string[]) => {
      const { id } = await client.applicationGroup.create({
        data: { organizationId, unitId: h.unit.id, status: 'REVIEW' },
      });
      await client.application.updateMany({
        where: { id: { in: ids } },
        data: { applicationGroupId: id },
      });
      return () => client.applicationGroup.findUnique({ where: { id } });
    },
    /** The link somebody applied with. */
    invited: (
      applicationId: string,
      over: Partial<Prisma.ApplicationInvitationUncheckedCreateInput> = {},
    ) => {
      const key = randomUUID();
      return client.applicationInvitation.create({
        data: {
          ...{ organizationId, unitId: h.unit.id, applicationId, createdBy: 'manager' },
          ...{ applicantName: 'Elena Vargas', applicantEmail: `${key}@example.test` },
          ...{ requestKey: key, tokenHash: key, tokenCipher: key, expiresAt: d('2027-02-01') },
          ...{ submittedAt: now, ...over },
        },
      });
    },
  };
}
type Office = Awaited<ReturnType<typeof office>>;

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('applications by hand (PostgreSQL)', () => {
  const [prisma, other] = [connect(), connect()];
  afterAll(() => Promise.all([prisma.$disconnect(), other.$disconnect()]));
  const test = (name: string, run: (h: Office) => Promise<void>) =>
    it(name, () => rolledBack(prisma, async (tx) => run(await office(keepsGoing(tx)))), 30_000);

  describe('one that came on paper', () => {
    test('needs a name, a home and the day', async (h) => {
      const { id } = await h.add();
      expect(await h.see(id)).toMatchObject({
        ...{ organizationId: h.organizationId, unitId: h.unit.id, status: 'SUBMITTED' },
        ...{ applicantName: 'Elena Vargas', applicantEmail: null, phone: null, note: null },
        ...{ monthlyIncome: null, moveInDate: null, applicationGroupId: null },
        appliedAt: new Date('2026-12-20T12:00:00.000Z'),
      });
    });

    test('keeps everything else it says', async (h) => {
      const { id } = await h.add({
        ...{ email: ' Rosa@Example.test ', phone: '(512) 555-0177', income: '4,200.50' },
        ...{ movesIn: '2027-01-15', appliedOn: '2026-12-28', note: 'Has a cat\nWorks nights' },
      });
      const row = await h.see(id);
      expect(row).toMatchObject({
        ...{ phone: '(512) 555-0177', note: 'Has a cat\nWorks nights' },
        ...{ moveInDate: d('2027-01-15'), appliedAt: now },
      });
      expect(row.applicantEmail?.toLowerCase()).toBe('rosa@example.test');
      expect(Number(row.monthlyIncome)).toBe(4200.5);
      // Nobody is written to about it.
      expect(await h.mails()).toEqual([]);
    });

    test('is for a home that can be rented', async (h) => {
      const elsewhere = await office(h.client);
      const { otherUnit, property, client } = h;
      const refused = { message: 'Choose a home.', field: 'home' };
      await expect(h.add({ home: elsewhere.unit.id })).rejects.toMatchObject(refused);
      await client.unit.update({ where: { id: otherUnit.id }, data: { status: 'ARCHIVED' } });
      await expect(h.add({ home: otherUnit.id })).rejects.toMatchObject(refused);
      await h.add();
      await client.property.update({ where: { id: property.id }, data: { archivedAt: now } });
      await expect(h.add()).rejects.toMatchObject(refused);
      expect(await client.application.count({ where: { unitId: h.unit.id } })).toBe(1);
    });
  });

  test('offers the homes building by building, and one that is archived where it is needed', async (h) => {
    const { client, organizationId, owner } = h;
    const building = async (name: string, over: Partial<Prisma.PropertyUncheckedCreateInput>) =>
      (
        await client.property.create({
          data: {
            ...{ organizationId, ownerId: owner.id, name, type: 'MULTI_UNIT' as const },
            ...{ street: '2 Test St', city: 'Austin', state: 'TX', postalCode: '78701' },
            ...over,
          },
        })
      ).id;
    const unit = async (
      propertyId: string,
      number: string,
      over: Partial<Prisma.UnitUncheckedCreateInput> = {},
    ) => (await client.unit.create({ data: { organizationId, propertyId, number, ...over } })).id;
    const house = await building('elm House', { type: 'SINGLE_UNIT' });
    const whole = await unit(house, 'Main', { isImplicit: true });
    const ten = await unit(h.property.id, '10');
    const gone = await unit(h.property.id, '3', { status: 'ARCHIVED' });
    const sold = await building('Sold', { archivedAt: now });
    const left = await unit(sold, '1');
    const read = async (kept?: string) =>
      (await homesToLet(organizationId, { kept, client })).map(({ name, homes }) => [
        name,
        homes.map(({ id }) => id),
      ]);
    expect(await read()).toEqual([
      ['elm House', [whole]],
      ['Test Oaks', [h.unit.id, h.otherUnit.id, ten]],
    ]);
    expect(await read(gone)).toEqual([
      ['elm House', [whole]],
      ['Test Oaks', [h.unit.id, h.otherUnit.id, gone, ten]],
    ]);
    expect((await read(left)).at(-2)).toEqual(['Sold', [left]]);
    // Whatever another landlord asks for.
    const elsewhere = await office(client);
    expect(
      (await homesToLet(elsewhere.organizationId, { kept: whole, client })).flatMap(({ homes }) =>
        homes.map(({ id }) => id),
      ),
    ).toEqual([elsewhere.unit.id, elsewhere.otherUnit.id]);
  });

  describe('one that is put right', () => {
    test('says what is right in every part of it', async (h) => {
      const id = await h.apply({
        ...{ phone: '512-555-0100', monthlyIncome: '4000', note: 'Old' },
        moveInDate: d('2027-01-01'),
      });
      const { createdAt, appliedAt } = await h.see(id);
      await h.change(id, {
        ...{ name: 'Elena Vargas-Reed', email: 'elena@example.test', income: '4100' },
        ...{ movesIn: '2027-02-01', note: 'New' },
      });
      const row = await h.see(id);
      expect(row).toMatchObject({
        ...{ applicantName: 'Elena Vargas-Reed', applicantEmail: 'elena@example.test' },
        // What is left empty is taken away.
        ...{ phone: null, note: 'New', moveInDate: d('2027-02-01'), createdAt },
        // Still the same day: it stays the very moment.
        appliedAt,
      });
      expect(Number(row.monthlyIncome)).toBe(4100);
      await h.change(id, { appliedOn: '2026-12-18' });
      expect(await h.see(id)).toMatchObject({
        ...{ appliedAt: new Date('2026-12-18T12:00:00.000Z'), applicantEmail: null, note: null },
        ...{ monthlyIncome: null, moveInDate: null },
      });
    });

    test('is only ever one of theirs', async (h) => {
      const elsewhere = await office(h.client);
      const id = await elsewhere.apply();
      const before = await elsewhere.see(id);
      await expect(h.change(id)).rejects.toMatchObject(GONE);
      await expect(h.withdraw(id)).rejects.toMatchObject(GONE);
      await expect(h.reopen(id)).rejects.toMatchObject(GONE);
      expect([await h.removal(id), await h.remove(id)]).toEqual([null, null]);
      expect(await elsewhere.see(id)).toEqual(before);
      // Nor can one be taken to a home of somebody else's.
      const mine = await h.apply();
      await expect(h.change(mine, { home: elsewhere.unit.id })).rejects.toMatchObject({
        ...{ message: 'Choose a home.', field: 'home' },
      });
      expect((await h.see(mine)).unitId).toBe(h.unit.id);
    });

    test('is held against the rules again once somebody is chosen', async (h) => {
      await saveRules(h.organizationId, { incomeTimes: 3, credit: null }, h.client);
      const id = await h.apply();
      await h.report(id, { income: '4000.00' });
      await h.choose(id);
      expect(await h.see(id)).toMatchObject({ decisionReason: 'criteria-exception' });
      await h.change(id, { income: '4500' });
      expect(await h.see(id)).toMatchObject({
        ...{ status: 'APPROVED', decisionReason: 'criteria-met', decidedAt: now },
      });
    });

    test('is measured by the asking rent, or by the market’s where there is none', async (h) => {
      await saveRules(h.organizationId, { incomeTimes: 3, credit: null }, h.client);
      const id = await h.apply();
      await h.report(id, { income: '4500.00' });
      await h.choose(id);
      const rents = async (listedRent: string | null, marketRent: string) => {
        const data = { listedRent, marketRent };
        await h.client.unit.update({ where: { id: h.unit.id }, data });
        await h.change(id, { income: '4500' });
        return (await h.see(id)).decisionReason;
      };
      expect(await rents('1500', '1900')).toBe('criteria-met');
      expect(await rents(null, '1900')).toBe('criteria-exception');
      expect(await rents(null, '1500')).toBe('criteria-met');
    });

    test('goes to another home with whoever applied with them', async (h) => {
      await saveRules(h.organizationId, { incomeTimes: 3, credit: null }, h.client);
      const [elena, ivo, mei] = [await h.apply(), await h.apply(), await h.apply()];
      const household = await h.group(elena, ivo);
      for (const [id, income] of [
        [elena, '2000.00'],
        [ivo, '1500.00'],
        [mei, '2000.00'],
      ]) {
        await h.report(id, { income });
        await h.choose(id);
      }
      const reasons = async () =>
        Promise.all([elena, ivo, mei].map(async (id) => (await h.see(id)).decisionReason));
      expect(await reasons()).toEqual(Array(3).fill('criteria-met'));
      const home = h.otherUnit.id;
      await h.change(elena, { home, income: '2000' });
      expect(
        await Promise.all([elena, ivo, mei].map(async (id) => (await h.see(id)).unitId)),
      ).toEqual([home, home, h.unit.id]);
      expect(await household()).toMatchObject({ unitId: home });
      // Both homes are looked at once more: neither of them has enough income now.
      expect(await reasons()).toEqual(Array(3).fill('criteria-exception'));
    });

    test('stays at a home that has been archived since', async (h) => {
      const id = await h.apply();
      await h.client.unit.update({ where: { id: h.unit.id }, data: { status: 'ARCHIVED' } });
      await h.change(id, { name: 'Elena V.' });
      expect(await h.see(id)).toMatchObject({ applicantName: 'Elena V.', unitId: h.unit.id });
      await h.client.unit.update({ where: { id: h.otherUnit.id }, data: { status: 'ARCHIVED' } });
      await expect(h.change(id, { home: h.otherUnit.id })).rejects.toMatchObject({ field: 'home' });
    });
  });

  describe('the letter to somebody who was declined', () => {
    test('says what is right as long as it hasn’t gone out', async (h) => {
      const { client, organizationId, owner } = h;
      const { id: away } = await client.property.create({
        data: {
          ...{ organizationId, ownerId: owner.id, name: 'Pine Court', type: 'MULTI_UNIT' },
          ...{ street: '5 Pine St', city: 'Tulsa', state: 'OK', postalCode: '74103' },
        },
      });
      const { id: home } = await client.unit.create({
        data: { organizationId, propertyId: away, number: '7' },
      });
      const id = await h.apply();
      await h.decline(id, false);
      const read = async () => (await h.see(id)).declineLetter;
      expect(await read()).toMatchObject({ to: 'Elena Vargas', home: 'Test Oaks · Unit 1' });
      await h.change(id, { name: 'Elena Reed' });
      const renamed = await read();
      expect(renamed).toMatchObject({
        ...{ to: 'Elena Reed', home: 'Test Oaks · Unit 1', state: 'TX', reasons: ['date'] },
      });
      await h.change(id, { name: 'Elena Reed', home });
      expect(await read()).toEqual({
        ...(renamed as object),
        home: 'Pine Court · Unit 7',
        state: 'OK',
      });
      expect(await h.see(id)).toMatchObject({ status: 'DECLINED', decidedAt: now });
    });

    test('doesn’t give away an address that the listing keeps to itself', async (h) => {
      const { client, organizationId, otherUnit } = h;
      await client.unit.update({ where: { id: otherUnit.id }, data: { bedrooms: 2 } });
      await client.listing.create({
        data: { organizationId, unitId: otherUnit.id, slug: 'a-home', showsAddress: false },
      });
      const [listed, asked] = [await h.apply(), await h.apply()];
      await h.invited(listed, { createdBy: FROM_LISTING });
      await h.invited(asked);
      for (const id of [listed, asked]) {
        await h.decline(id, false);
        await h.change(id, { home: otherUnit.id });
      }
      expect((await h.see(listed)).declineLetter).toMatchObject({
        home: '2-bed apartment in Austin',
      });
      expect((await h.see(asked)).declineLetter).toMatchObject({ home: 'Test Oaks · Unit 2' });
    });

    test('stays as they got it, and can go to their right address', async (h) => {
      const id = await h.apply({ applicantEmail: 'wrong@example.test' });
      await h.decline(id);
      expect(await h.letter(id)).toMatchObject({ mail: { state: 'sent' }, told: true });
      const { declineLetter } = await h.see(id);
      await h.change(id, { name: 'Elena Reed', email: 'Right@Example.test' });
      expect((await h.see(id)).declineLetter).toEqual(declineLetter);
      // To that address nothing went yet.
      expect(await h.letter(id)).toEqual({ mail: null, told: true });
      await sendLetter(h.sender, id, h.channel, { client: h.client });
      expect(h.sent().map(({ recipient }) => recipient)).toEqual([
        ...['wrong@example.test', 'right@example.test'],
      ]);
      expect(await h.letter(id)).toMatchObject({ mail: { state: 'sent' }, told: true });
    });

    test('is still theirs to put right after an email that never left', async (h) => {
      const id = await h.apply({ applicantEmail: 'elena@example.test' });
      h.send.mockResolvedValueOnce({ status: 'FAILED', errorCode: 'INVALID_ADDRESS' });
      await h.decline(id);
      expect(await h.letter(id)).toMatchObject({ mail: { state: 'failed' }, told: false });
      await h.change(id, { name: 'Elena Reed', email: 'elena@example.test' });
      expect((await h.see(id)).declineLetter).toMatchObject({ to: 'Elena Reed' });
    });
  });

  describe('somebody who doesn’t want the home any more', () => {
    test('is taken out, whatever had been decided', async (h) => {
      await saveRules(h.organizationId, { incomeTimes: 3, credit: null }, h.client);
      const [asked, screened, chosen, beside] = [
        await h.apply(),
        await h.apply({ status: 'SCREENING' }),
        await h.apply(),
        await h.apply(),
      ];
      const household = await h.group(chosen, beside);
      const alone = await h.group(screened);
      for (const id of [chosen, beside]) {
        await h.report(id, { income: '2500.00' });
        await h.choose(id);
      }
      const { tenant, client } = h;
      await client.application.update({
        where: { id: chosen },
        data: { promotedTenantId: tenant.id, promotedAt: now, promotedBy: 'manager' },
      });
      for (const id of [asked, screened, chosen]) await h.withdraw(id, minutes(5));
      for (const id of [asked, screened, chosen])
        expect(await h.see(id)).toMatchObject({
          ...{ status: 'WITHDRAWN', decidedAt: minutes(5), decidedBy: 'manager' },
          ...{ decisionReason: null, promotedTenantId: null, promotedAt: null, promotedBy: null },
        });
      // As a tenant without a lease they stay in the contacts.
      expect(await client.tenant.findUnique({ where: { id: tenant.id } })).toBeTruthy();
      // The one beside them earns too little alone, and speaks for both.
      expect(await h.see(beside)).toMatchObject({ decisionReason: 'criteria-exception' });
      expect(await household()).toMatchObject({ status: 'APPROVED' });
      expect(await alone()).toMatchObject({ status: 'WITHDRAWN' });
      expect(await h.mails()).toEqual([]);
      // A second press changes nothing.
      await h.withdraw(asked, minutes(9));
      expect(await h.see(asked)).toMatchObject({ decidedAt: minutes(5) });
    });

    test('isn’t somebody who was told no', async (h) => {
      const id = await h.apply();
      await h.decline(id, false);
      await expect(h.withdraw(id)).rejects.toMatchObject(DECIDED);
      expect(await h.see(id)).toMatchObject({ status: 'DECLINED' });
    });

    test('stays out when a report on them arrives after that', async (h) => {
      const { client, organizationId } = h;
      const id = await h.apply();
      await client.screeningConsent.create({
        data: {
          ...{ organizationId, applicationId: id, provider: 'mock', consentVersion: '1' },
          consentedAt: now,
        },
      });
      const asking = vi
        .spyOn(MockScreeningProvider.prototype, 'request')
        .mockImplementationOnce(async () => {
          await h.withdraw(id);
          return { id: `report-${id}`, status: 'pending' };
        });
      await orderReport(organizationId, id, client);
      expect(asking).toHaveBeenCalledTimes(1);
      asking.mockRestore();
      expect(await h.see(id)).toMatchObject({
        ...{ status: 'WITHDRAWN', decidedAt: now, reports: [{ status: 'pending' }] },
      });
    });

    test('can’t be chosen, screened or declined', async (h) => {
      const id = await h.apply();
      await h.report(id);
      await h.withdraw(id);
      await expect(h.choose(id)).rejects.toMatchObject(DECIDED);
      await expect(h.report(id)).rejects.toMatchObject(DECIDED);
      await expect(removeReport(h.organizationId, id, h)).rejects.toMatchObject(DECIDED);
      await expect(h.decline(id)).rejects.toMatchObject(DECIDED);
      expect((await h.see(id)).reports).toHaveLength(1);
    });
  });

  describe('somebody without an email address', () => {
    test('is screened by no provider, but can be chosen and becomes a tenant', async (h) => {
      const { client, organizationId } = h;
      const id = await h.apply({ applicantEmail: null, phone: '512-555-0177' });
      await client.screeningConsent.create({
        data: {
          ...{ organizationId, applicationId: id, provider: 'mock', consentVersion: '1' },
          consentedAt: now,
        },
      });
      const row = await h.see(id);
      expect(canOrderReport(row, [], now)).toBe(false);
      expect(canOrderReport({ ...row, applicantEmail: 'e@example.test' }, [], now)).toBe(true);
      await expect(orderReport(organizationId, id, client)).rejects.toMatchObject({
        message: 'Elena Vargas has no email address.',
      });
      expect(await h.see(id)).toEqual(row);
      await h.report(id);
      await h.choose(id);
      // Somebody else without one is not the same person.
      await client.tenant.create({ data: { organizationId, name: 'Elena Vargas' } });
      const promoted = await promoteApplication(h.actor, id, {}, client);
      if (promoted.status !== 'promoted') throw new Error(promoted.status);
      expect(promoted.reused).toBe(false);
      expect(await client.tenant.findUnique({ where: { id: promoted.tenantId } })).toMatchObject({
        name: 'Elena Vargas',
        email: null,
        phone: '512-555-0177',
      });
    });

    test('isn’t somebody with a wrong one, who becomes no tenant', async (h) => {
      const id = await h.apply({ applicantEmail: 'elena.example.test' });
      await h.report(id);
      await h.choose(id);
      await expect(promoteApplication(h.actor, id, {}, h.client)).rejects.toMatchObject({
        message: 'This application needs a valid applicant name and email before promotion.',
      });
      expect(await h.see(id)).toMatchObject({ status: 'APPROVED', promotedTenantId: null });
    });

    test('is declined without an email, which goes to those beside them', async (h) => {
      const [paper, web] = [
        await h.apply({ applicantName: 'Ann Ito', applicantEmail: null }),
        await h.apply({ applicantEmail: 'elena@example.test' }),
      ];
      const data = new FormData();
      data.append('reason', 'rented');
      data.append('email', 'on');
      const { client } = h;
      expect(await decline(h.sender, [paper, web], data, h.channel, { client, now })).toEqual({
        mails: {
          ...{ sent: ['Elena Vargas'], test: false },
          problems: ['Ann Ito has no email address.'],
        },
      });
      for (const id of [paper, web]) expect(await h.see(id)).toMatchObject({ status: 'DECLINED' });
      expect(h.sent().map(({ recipient }) => recipient)).toEqual(['elena@example.test']);
      expect(await h.letter(paper)).toEqual({ mail: null, told: false });
    });
  });

  test('leaves whoever withdrew out of who wants the home', async (h) => {
    const { client, organizationId } = h;
    await saveRules(organizationId, { incomeTimes: 3, credit: null }, client);
    const [gone, beside] = [
      await h.apply({ monthlyIncome: '3000' }),
      await h.apply({ monthlyIncome: '3000', appliedAt: minutes(-60 * 24 * 3) }),
    ];
    await h.group(gone, beside);
    const wanted = async () => {
      const homes = allHomes(await loadHomes(manager(organizationId), now, { client }));
      const { openings } = await loadLeasing(manager(organizationId), now, { client });
      const [letter] = await declining(organizationId, [beside], { client, now });
      return [
        homes.find(({ id }) => id === h.unit.id)?.applicants,
        openings.find(({ home }) => home.id === h.unit.id)?.applicants.map(({ id }) => id),
        letter.letter.reasons,
      ];
    };
    // Together they earn enough.
    expect(await wanted()).toEqual([2, [gone, beside], []]);
    await h.withdraw(gone);
    expect(await wanted()).toEqual([1, [beside], ['income']]);
  });

  describe('one that is opened again', () => {
    test('stands where its report has it', async (h) => {
      const { client, organizationId } = h;
      const reported = async (status: string) => {
        const id = await h.apply();
        await client.screeningReport.create({
          data: {
            ...{ organizationId, applicationId: id, provider: 'mock', status },
            ...{ providerReference: randomUUID(), summary: {} },
          },
        });
        return id;
      };
      const ids = {
        SUBMITTED: await h.apply(),
        SCREENING: await reported('pending'),
        REVIEW: await reported('complete'),
      };
      const household = await h.group(ids.REVIEW);
      for (const [status, id] of Object.entries(ids)) {
        await h.withdraw(id);
        await h.reopen(id);
        expect(await h.see(id)).toMatchObject({ status, decidedAt: null, decidedBy: null });
      }
      expect(await household()).toMatchObject({ status: 'REVIEW' });
      // One that nobody has decided on stays as it is.
      const before = await h.see(ids.SUBMITTED);
      await h.reopen(ids.SUBMITTED);
      expect(await h.see(ids.SUBMITTED)).toEqual(before);
      await h.report(ids.REVIEW);
      await h.choose(ids.REVIEW);
      await h.reopen(ids.REVIEW);
      expect(await h.see(ids.REVIEW)).toMatchObject({ status: 'APPROVED', decidedAt: now });
    });

    test('stands where the last of several reports has it', async (h) => {
      const { client, organizationId } = h;
      const id = await h.apply();
      for (const [status, away] of [
        ['pending', -30],
        ['complete', -60],
      ] as const)
        await client.screeningReport.create({
          data: {
            ...{ organizationId, applicationId: id, provider: 'mock', status, summary: {} },
            ...{ providerReference: randomUUID(), createdAt: minutes(away) },
          },
        });
      await h.withdraw(id);
      await h.reopen(id);
      expect(await h.see(id)).toMatchObject({ status: 'SCREENING' });
    });

    test('keeps the letter that went out, and can end with another one', async (h) => {
      const id = await h.apply({ applicantEmail: 'elena@example.test' });
      await h.report(id);
      await h.decline(id);
      const [first] = await h.mails();
      expect(first.eventKey).toBe(letterKey(id));
      await h.reopen(id);
      expect(await h.see(id)).toMatchObject({
        ...{ status: 'REVIEW', declineLetter: null, decisionReason: null, decidedAt: null },
      });
      expect(await h.letter(id)).toEqual({ mail: null, told: false });
      expect(await h.mails()).toEqual([{ ...first, eventKey: `${letterKey(id)}:${first.id}` }]);
      // The next no is news to them once more.
      expect(await h.decline(id, true, minutes(5))).toMatchObject({
        mails: { sent: ['Elena Vargas'], problems: [] },
      });
      expect(h.sent()).toHaveLength(2);
      const keys = (await h.mails()).map(({ eventKey }) => eventKey);
      expect(keys.toSorted()).toEqual([letterKey(id), `${letterKey(id)}:${first.id}`]);
      expect(await h.letter(id)).toMatchObject({ mail: { state: 'sent' }, told: true });
    });

    test('leaves the letters to everybody else as they are', async (h) => {
      const [id, beside] = [await h.apply(), await h.apply()];
      for (const one of [id, beside]) await h.decline(one);
      await h.reopen(id);
      expect(await h.letter(beside)).toMatchObject({ mail: { state: 'sent' }, told: true });
      expect((await h.mails()).map(({ eventKey }) => eventKey)).toContain(letterKey(beside));
    });
  });

  describe('one that is deleted', () => {
    test('takes along what the question named, and nothing else', async (h) => {
      const { client, organizationId } = h;
      const [id, beside] = [await h.apply(), await h.apply()];
      const household = await h.group(id, beside);
      expect(await h.removal(id)).toEqual({ kept: null, gone: [] });
      await h.report(id);
      const invitation = await h.invited(id);
      await client.applicationInvitationAttempt.create({
        data: {
          ...{ invitationId: invitation.id, generation: 1, requestKey: randomUUID() },
          ...{ status: 'ACCEPTED', createdBy: 'manager' },
        },
      });
      const removal = { kept: null, gone: ['1 screening report', 'their invitation'] };
      // It was opened before the report came: nothing happens yet.
      expect(await h.remove(id)).toEqual({ removal });
      expect((await h.see(id)).reports).toHaveLength(1);
      expect(await h.remove(id, removal.gone)).toEqual({ deleted: true });
      for (const gone of [id, invitation.id]) expect(await namedIn(client, gone)).toEqual([]);
      expect(await h.remove(id, removal.gone)).toBeNull();
      expect(await household()).toMatchObject({ status: 'SUBMITTED' });
      // Its last member takes a household along.
      expect(await h.remove(beside)).toEqual({ deleted: true });
      expect(await household()).toBeNull();
      expect(await client.application.count({ where: { organizationId } })).toBe(0);
    });

    test('counts more than one report', async (h) => {
      const { client, organizationId } = h;
      const id = await h.apply();
      for (const creditScore of [700, 710])
        await client.screeningReport.create({
          data: {
            ...{ organizationId, applicationId: id, provider: 'mock', status: 'complete' },
            ...{ providerReference: randomUUID(), summary: { creditScore } },
          },
        });
      expect(await h.removal(id)).toEqual({ kept: null, gone: ['2 screening reports'] });
    });

    test('leaves whoever was chosen with them to be looked at alone', async (h) => {
      await saveRules(h.organizationId, { incomeTimes: 3, credit: null }, h.client);
      const [id, beside] = [await h.apply(), await h.apply()];
      for (const one of [id, beside]) {
        await h.report(one, { income: '2500.00' });
        await h.choose(one);
      }
      expect(await h.see(beside)).toMatchObject({ decisionReason: 'criteria-met' });
      expect(await h.remove(id, ['1 screening report'])).toEqual({ deleted: true });
      expect(await h.see(beside)).toMatchObject({ decisionReason: 'criteria-exception' });
    });

    test('is kept once they were told no, also when that was taken back', async (h) => {
      const [told, quiet, failed] = [await h.apply(), await h.apply(), await h.apply()];
      await h.decline(told);
      const kept = { kept: 'letter', gone: [] };
      expect(await h.remove(told)).toEqual({ removal: kept });
      await h.reopen(told);
      expect(await h.removal(told)).toEqual(kept);
      expect(await h.remove(told)).toEqual({ removal: kept });
      expect(await h.see(told)).toMatchObject({ status: 'SUBMITTED' });
      // Not when nobody ever wrote to them, or that never left.
      await h.decline(quiet, false);
      expect(await h.remove(quiet)).toEqual({ deleted: true });
      h.send.mockResolvedValueOnce({ status: 'FAILED', errorCode: 'INVALID_ADDRESS' });
      await h.decline(failed);
      expect(await h.remove(failed)).toEqual({ deleted: true });
    });

    test('is kept while a tenant came of it', async (h) => {
      const id = await h.apply();
      await h.report(id);
      await h.choose(id);
      await h.client.application.update({
        where: { id },
        data: { promotedTenantId: h.tenant.id, promotedAt: now, promotedBy: 'manager' },
      });
      const removal = { kept: 'tenant', gone: ['1 screening report'] };
      expect(await h.remove(id, removal.gone)).toEqual({ removal });
      await h.choose(id, false);
      expect(await h.remove(id, removal.gone)).toEqual({ deleted: true });
      expect(await h.client.tenant.findUnique({ where: { id: h.tenant.id } })).toBeTruthy();
    });
  });

  describe('a report from outside the app', () => {
    const facts = { income: null, credit: 700, background: null, evictions: null, agreed: true };

    test('has the day it was made on', async (h) => {
      const id = await h.apply();
      const write = (madeOn: string, credit = 700) =>
        recordReport(h.actor, id, { ...facts, credit, madeOn }, { client: h.client, now });
      await expect(write('2026-12-30')).rejects.toMatchObject({
        ...{ message: 'This date is in the future.', field: 'madeOn' },
      });
      for (const wrong of ['', '2026-02-30', 'soon'])
        await expect(write(wrong)).rejects.toMatchObject({
          ...{ message: 'Enter the date of the report.', field: 'madeOn' },
        });
      expect((await h.see(id)).reports).toEqual([]);
      await write('2026-12-20');
      const made = async () => {
        const { reports, ...row } = await h.see(id);
        expect(reports).toHaveLength(1);
        expect(row.status).toBe('REVIEW');
        const [{ completedAt, summary }] = reports;
        return [completedAt, summary];
      };
      const noon = new Date('2026-12-20T12:00:00.000Z');
      expect(await made()).toEqual([noon, { creditScore: 700 }]);
      // Put right it is still the one report, and keeps the moment of its day.
      await write('2026-12-20', 688);
      expect(await made()).toEqual([noon, { creditScore: 688 }]);
      await write('2026-12-28');
      expect(await made()).toEqual([now, { creditScore: 700 }]);
      // Put right later on the same day, too.
      const later = { client: h.client, now: minutes(90) };
      await recordReport(h.actor, id, { ...facts, credit: 712, madeOn: '2026-12-28' }, later);
      expect(await made()).toEqual([now, { creditScore: 712 }]);
    });

    test('is written beside one of a provider’s, not over it', async (h) => {
      const { client, organizationId } = h;
      const id = await h.apply();
      await client.screeningReport.create({
        data: {
          ...{ organizationId, applicationId: id, provider: 'mock', status: 'complete' },
          ...{ providerReference: 'ordered', summary: { creditScore: 640 } },
          createdAt: minutes(-60),
        },
      });
      await h.report(id, { credit: 700 });
      const summaries = async () => (await h.see(id)).reports.map(({ summary }) => summary);
      expect(await summaries()).toEqual([{ creditScore: 700 }, { creditScore: 640 }]);
      // Taken away again, the one of the provider counts as before.
      await removeReport(organizationId, id, { client });
      expect(await summaries()).toEqual([{ creditScore: 640 }]);
      expect(await h.see(id)).toMatchObject({ status: 'REVIEW', consents: [] });
    });

    test('can be taken away, with their word that they agreed to it', async (h) => {
      const { client, organizationId } = h;
      const [id, beside] = [await h.apply(), await h.apply()];
      const household = await h.group(id, beside);
      await client.screeningConsent.create({
        data: {
          ...{ organizationId, applicationId: id, provider: 'mock', consentVersion: '1' },
          consentedAt: now,
        },
      });
      for (const one of [id, beside]) await h.report(one);
      await removeReport(organizationId, id, { client });
      expect(await h.see(id)).toMatchObject({
        ...{ status: 'SUBMITTED', reports: [], consents: [{ provider: 'mock' }] },
      });
      // Nobody else’s.
      expect(await h.see(beside)).toMatchObject({
        ...{ status: 'REVIEW', reports: [{}], consents: [{}] },
      });
      expect(await household()).toMatchObject({ status: 'REVIEW' });
      const single = await h.apply();
      const alone = await h.group(single);
      await h.report(single);
      expect(await alone()).toMatchObject({ status: 'REVIEW' });
      await removeReport(organizationId, single, { client });
      expect(await alone()).toMatchObject({ status: 'SUBMITTED' });
      await h.choose(beside);
      await expect(removeReport(organizationId, beside, { client })).rejects.toMatchObject(DECIDED);
      await expect(removeReport('another', beside, { client })).rejects.toMatchObject({
        message: 'Application not found.',
      });
      expect((await h.see(beside)).reports).toHaveLength(1);
    });
  });

  describe('two people at once', () => {
    const together = (name: string, run: (h: Office) => Promise<void>) =>
      it(
        name,
        async () => {
          const h = await office(prisma);
          try {
            await run(h);
          } finally {
            const { organizationId } = h;
            await prisma.application.deleteMany({ where: { organizationId } });
            await prisma.tenant.deleteMany({ where: { organizationId } });
            await prisma.property.deleteMany({ where: { organizationId } });
            await prisma.organization.delete({ where: { id: organizationId } });
          }
        },
        30_000,
      );

    together('don’t choose somebody who has just withdrawn', async (h) => {
      const id = await h.apply();
      await h.report(id);
      const choosing = whileOpen(
        prisma,
        (tx) => withdrawApplication(h.actor, id, { client: inside(tx), now }),
        () =>
          chooseApplicant(h.actor, id, true, { client: other, now }).then(
            () => 'chosen',
            ({ message }) => message,
          ),
      );
      expect(await choosing).toBe(DECIDED.message);
      expect(await h.see(id)).toMatchObject({ status: 'WITHDRAWN' });
    });

    together('don’t delete a report that has just come', async (h) => {
      const id = await h.apply();
      const deleting = whileOpen(
        prisma,
        (tx) =>
          recordReport(
            h.actor,
            id,
            { income: null, credit: 700, background: null, evictions: null, agreed: true },
            { client: inside(tx), now },
          ),
        () => deleteApplication(h.organizationId, id, [], { client: other, now }),
      );
      expect(await deleting).toEqual({ removal: { kept: null, gone: ['1 screening report'] } });
      expect((await h.see(id)).reports).toHaveLength(1);
    });

    together('count whoever comes to a home while somebody is chosen there', async (h) => {
      await saveRules(h.organizationId, { incomeTimes: 3, credit: null }, prisma);
      const [coming, there] = [await h.apply(), await h.apply({ unitId: h.otherUnit.id })];
      for (const id of [coming, there]) await h.report(id, { income: '2500.00' });
      await h.choose(coming);
      expect(await h.see(coming)).toMatchObject({ decisionReason: 'criteria-exception' });
      await whileOpen(
        prisma,
        (tx) => chooseApplicant(h.actor, there, true, { client: inside(tx), now }),
        () =>
          changeApplication(
            h.organizationId,
            coming,
            h.facts({ home: h.otherUnit.id, income: '2500' }),
            { client: other, now },
          ),
      );
      for (const id of [coming, there])
        expect(await h.see(id)).toMatchObject({
          ...{ status: 'APPROVED', unitId: h.otherUnit.id, decisionReason: 'criteria-met' },
        });
    });
  });
});
