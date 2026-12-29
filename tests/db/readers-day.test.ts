import { randomUUID } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { changeApplication } from '@/lib/applications/change';
import { parseApplication } from '@/lib/applications/fields';
import type { AuthSession } from '@/lib/auth/session';
import { conditionOf } from '@/lib/condition/load';
import { connect } from '@/lib/db/connect';
import { depositOf, loadDeposit } from '@/lib/deposits/load';
import { search } from '@/lib/find/search';
import { loadHomes } from '@/lib/homes/load';
import { allHomes } from '@/lib/homes/look';
import { newLeaseDraft } from '@/lib/lease-create/start';
import { loadLeasing } from '@/lib/leasing/load';
import { changeRepair } from '@/lib/maintenance/change';
import { serializeMaintenanceEditor } from '@/lib/maintenance/editor';
import { createRequestAsManager, getMaintenanceEditor } from '@/lib/maintenance/service';
import { recordReport } from '@/lib/screening/review';
import { loadTenantHome } from '@/lib/tenant-portal';
import { helper, manager } from '../support/team';
import { applied } from './applied';
import { d } from './landlord';
import { messageLandlord } from './message-landlord';
import { rolledBack } from './rolled-back';
import { stayLandlord } from './stay-landlord';

vi.mock('@/lib/notifications/history', () => ({ emailTrouble: async () => null }));

import { readToday } from '@/lib/today/load';
import { tasksOf, type Task } from '@/lib/today/tasks';

/** Eight in the evening of December 29 in Chicago, where it is December 30 in UTC already. */
const evening = new Date('2026-12-30T02:00:00.000Z');
const [HERE, UTC] = ['2026-12-29', '2026-12-30'];
const zone = 'America/Chicago';
/** An hour before that, and at noon. */
const [lately, noon] = [new Date('2026-12-30T01:00:00.000Z'), new Date('2026-12-29T18:00:00.000Z')];

/** Where a day stands in what was loaded: "applied", "repairs.0.since". */
function places(value: unknown, day: string, path: string[] = []): string[] {
  if (value === day) return [path.join('.')];
  return value && typeof value === 'object'
    ? Object.entries(value).flatMap(([name, inner]) => places(inner, day, [...path, name]))
    : [];
}

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('the reader’s own day', () => {
  const database = connect();
  afterAll(() => database.$disconnect());
  const check = (name: string, run: (client: PrismaClient) => Promise<void>) =>
    it(name, () => rolledBack(database, run), 30_000);

  /** One home let, one offered, one let to somebody else than asked, one just left. */
  async function office(client: PrismaClient) {
    const h = await stayLandlord(client, evening);
    const { organizationId } = h;
    await client.organization.update({
      where: { id: organizationId },
      data: { listingSlug: `harbor-${randomUUID()}` },
    });
    const own = await h.lives([h.alex], '2026-03-01', { term: 'FIXED' });
    const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: own.unitId } });
    await client.maintenanceRequest.create({
      data: { organizationId, propertyId, unitId: own.unitId, title: 'Leak', createdAt: lately },
    });
    await client.renewalOffer.create({
      data: {
        ...{ organizationId, leaseId: own.id, monthlyRent: '1900', endDate: d('2028-02-29') },
        ...{ sentById: h.jordan.id, sentAt: lately, remindedAt: lately },
        ...{ answer: 'AGREED', answeredAt: lately, answeredById: h.alex.id },
      },
    });
    await client.paymentReminderPreview.create({
      data: {
        ...{ organizationId, managerId: h.jordan.id, leaseId: own.id, propertyId },
        ...{ unitId: own.unitId, channel: 'EMAIL', fingerprint: randomUUID(), snapshot: {} },
        ...{ expiresAt: lately, dispatchedAt: lately },
        attempts: {
          create: {
            ...{ tenantId: h.alex.id, recipient: h.alex.email, status: 'ACCEPTED' },
            ...{ subject: 'Rent', body: 'Rent', provider: 'smtp' },
          },
        },
      },
    });

    const vacant = await h.home();
    await client.unit.update({ where: { id: vacant }, data: { status: 'VACANT' } });
    const apply = (unitId: string, applicantName: string, data: object) =>
      client.application.create({
        data: {
          ...{ organizationId, unitId, applicantName },
          ...{ applicantEmail: `${randomUUID()}@example.test`, ...data },
        },
      });
    await apply(vacant, 'Mei Lin', { appliedAt: lately });
    await apply(vacant, 'Tom Ashby', {
      ...{ appliedAt: d('2026-12-20'), status: 'APPROVED', decidedAt: lately },
    });
    await client.listing.create({
      data: {
        ...{ organizationId, unitId: vacant, slug: 'home', openSince: lately },
        questions: {
          create: { name: 'Ida', email: 'ida@example.test', text: 'Pets?', createdAt: lately },
        },
      },
    });
    await client.applicationInvitation.create({
      data: {
        ...{ organizationId, unitId: vacant, applicantName: 'Ben', createdBy: h.jordan.id },
        ...{ applicantEmail: 'ben@example.test', requestKey: randomUUID() },
        ...{ tokenHash: randomUUID(), tokenCipher: 'x', expiresAt: d('2027-01-20') },
        ...{ createdAt: lately },
        attempts: {
          create: {
            ...{ generation: 1, status: 'ACCEPTED', provider: 'smtp', requestKey: randomUUID() },
            ...{ createdBy: h.jordan.id, createdAt: lately },
          },
        },
      },
    });
    await client.lease.create({
      data: {
        ...{ organizationId, unitId: vacant, status: 'DRAFT', updatedAt: lately },
        ...{ startDate: d('2027-01-15'), endDate: d('2028-01-14') },
        ...{ monthlyRent: '1500', deposit: '0' },
        tenants: { create: { tenantId: await h.tenant('Tom Ashby'), isPrimary: true } },
        draft: { create: { data: {} } },
      },
    });

    const taken = await h.lives([await h.resident('Dana Das')], '2026-12-15', { signedAt: lately });
    await apply(taken.unitId, 'Ann Bo', { appliedAt: d('2026-12-01') });
    await client.conditionReport.create({
      data: {
        ...{ organizationId, leaseId: taken.id, at: 'MOVE_IN' },
        ...{ landlordOn: lately, landlordBy: 'Jordan Mills', tenantOn: lately, tenantBy: 'Dana' },
        rooms: {
          create: {
            ...{ name: 'Kitchen', position: 0 },
            entries: { create: { side: 'LANDLORD', by: 'Jordan', byId: h.jordan.id, text: 'New' } },
          },
        },
      },
    });

    const left = await h.lives([await h.resident('Kim Lee')], '2025-12-01', {
      ...{ status: 'ENDED', endDate: d('2026-11-30'), moveOutDate: d('2026-11-30') },
    });
    await client.depositReturn.create({
      data: {
        ...{ organizationId, leaseId: left.id, sentAt: lately, sentBy: 'Jordan Mills' },
        settledOn: d('2026-12-28'),
        statement: { tenants: ['Kim Lee'], until: '2026-11-30', back: 100, short: 0 },
      },
    });
    return {
      ...{ ...h, own: own.unitId, vacant, taken: taken.unitId, left: left.unitId },
      reports: { condition: taken.id, deposit: left.id },
    };
  }

  check('is in every row of Homes', async (client) => {
    const h = await office(client);
    const load = async (where?: string) => {
      const homes = await loadHomes({ ...manager(h.organizationId), zone: where }, evening, {
        client,
      });
      const days = (day: string) => {
        const all = [h.own, h.vacant, h.taken, h.left].map((unitId) =>
          places(
            allHomes(homes).find(({ id }) => id === unitId),
            day,
          ).sort(),
        );
        return all.flat().length ? all : [];
      };
      return { today: homes.today, month: homes.month, here: days(HERE), utc: days(UTC) };
    };
    const known = [
      [
        ...['lease.offer.answered', 'lease.offer.reminded', 'lease.offer.sent'],
        ...['reminded', 'repairs.0.since'],
      ],
      ['applied', 'asked.since', 'chosen.on', 'draft.edited', 'listed'],
      [
        ...['condition.0.progress.confirmed.LANDLORD', 'condition.0.progress.confirmed.TENANT'],
        'leftOver.since',
      ],
      ['deposits.0.sent'],
    ];
    expect(await load(zone)).toEqual({ today: HERE, month: '2026-12', here: known, utc: [] });
    expect(await load()).toEqual({ today: UTC, month: '2026-12', here: [], utc: known });
  });

  check('is on the page of a lease', async (client) => {
    const { organizationId, jordan, reports } = await office(client);
    const seen = async (where: string | undefined, day: string) => [
      ...places(
        await conditionOf({ ...jordan, zone: where }, reports.condition, { client, now: evening }),
        day,
      ),
      ...places(
        await depositOf(organizationId, reports.deposit, { client, now: evening, zone: where }),
        day,
      ),
    ];
    const known = ['0.progress.confirmed.LANDLORD', '0.progress.confirmed.TENANT', 'sent'];
    expect([await seen(zone, HERE), await seen(zone, UTC)]).toEqual([known, []]);
    expect([await seen(undefined, HERE), await seen(undefined, UTC)]).toEqual([[], known]);
    // The evening of the last day to send a deposit statement.
    const now = new Date('2026-12-31T02:00:00.000Z');
    const due = async (where?: string) =>
      (await loadDeposit({ ...jordan, zone: where }, reports.deposit, { client, now }))!.due;
    expect(await due(zone)).toMatchObject({ on: '2026-12-30', past: false });
    expect(await due()).toMatchObject({ on: '2026-12-30', past: true });
  });

  check('is on every card of Leasing', async (client) => {
    const h = await office(client);
    const days = async (where: string | undefined, day: string) => {
      const who = { ...manager(h.organizationId), zone: where };
      const { openings } = await loadLeasing(who, evening, { client });
      const opening = openings.find(({ home }) => home.id === h.vacant)!;
      return places({ ...opening, home: null }, day).sort();
    };
    const known = [
      ...['applicants.0.applied', 'applicants.1.chosen', 'invited.0.sent'],
      ...['listing.since', 'questions.0.asked'],
    ];
    const swapped = known.map((place) =>
      place.replace(/^applicants\.(\d)/, (_, at) => `applicants.${1 - Number(at)}`),
    );
    const here = await days(zone, HERE);
    // Those who can be compared stand first, whoever they are.
    expect([known, swapped.sort()]).toContainEqual(here);
    expect(await days(zone, UTC)).toEqual([]);
    expect(await days(undefined, UTC)).toEqual(here);
    expect(await days(undefined, HERE)).toEqual([]);
  });

  check('decides what is today, tomorrow and how late the rent is', async (client) => {
    const h = await messageLandlord(client, evening);
    const { organizationId, propertyId, own, shared, alex, jordan } = h;
    await h.post();
    for (const month of ['09', '10', '11']) await h.pay(own.id, '1850.00', `2026-${month}-01`);
    for (const month of ['10', '11', '12']) await h.pay(shared.id, '1850.00', `2026-${month}-01`);
    const repair = (title: string, more: object) =>
      client.maintenanceRequest.create({
        data: { organizationId, propertyId, unitId: shared.unitId, title, ...more },
      });
    await repair('Door', { status: 'ASSIGNED', bookedFor: d(UTC), createdAt: d('2026-12-20') });
    await repair('Sink', { status: 'ASSIGNED', bookedFor: d(HERE), createdAt: d('2026-12-20') });
    await repair('Tap', { createdAt: noon });
    // The evening before.
    await h.write(alex, [alex], 'When does the painter come?', -25 * 60);

    const lines = (tasks: Task[]) => tasks.map(({ what, when }) => `${what}: ${when}`);
    const seen = async (where: string | undefined, now = evening) => {
      const viewer = { ...manager(organizationId), subjectId: jordan.id, zone: where };
      const tasks = tasksOf(await readToday(viewer, now, client));
      return { now: lines(tasks.now), next: lines(tasks.next) };
    };
    expect(await seen(zone)).toEqual({
      now: ['$1,850 late: 28 days', 'Message from Alex Rivera: Yesterday', 'Tap: Today'],
      next: ['Sink: Today', 'Door: Tomorrow'],
    });
    expect(await seen(undefined)).toEqual({
      now: [
        ...['$1,850 late: 29 days', 'Message from Alex Rivera: Yesterday'],
        ...['Sink: Yesterday', 'Tap: Yesterday'],
      ],
      next: ['Door: Today'],
    });
    // Where the day begins before it does in UTC.
    expect((await seen('Pacific/Kiritimati', new Date('2026-12-29T11:00:00.000Z'))).next).toEqual([
      'Door: Today',
    ]);
  });

  check('is another one than the month that the rent is for', async (client) => {
    const h = await stayLandlord(client, evening);
    const { unitId } = await h.lives([h.alex], '2026-12-01');
    const seen = async (now: string, where?: string) => {
      const homes = await loadHomes({ ...manager(h.organizationId), zone: where }, new Date(now), {
        client,
      });
      const { state, openCents } = allHomes(homes).find(({ id }) => id === unitId)!;
      return [homes.today, homes.month, state, openCents];
    };
    // New Year's Eve in Chicago: the rent for January is due by the day in UTC, for everybody.
    const january = ['2027-01', 'due', 185_000];
    expect(await seen('2027-01-01T02:00:00Z', zone)).toEqual(['2026-12-31', ...january]);
    expect(await seen('2027-01-01T02:00:00Z')).toEqual(['2027-01-01', ...january]);
  });

  check('is not when a lease that was offered starts', async (client) => {
    const h = await stayLandlord(client, evening);
    const lease = await h.lives([h.alex], '2025-06-01', { term: 'MONTHLY' });
    // The rent for January is due that day in Chicago, and was the day before in UTC.
    const sentAt = new Date('2027-01-02T02:00:00Z');
    await client.renewalOffer.create({
      data: {
        ...{ organizationId: h.organizationId, leaseId: lease.id, monthlyRent: '1900' },
        ...{ endDate: d('2028-01-31'), sentById: h.jordan.id, sentAt },
        ...{ answer: 'AGREED', answeredAt: sentAt, answeredById: h.alex.id },
      },
    });
    const seen = async (where?: string) => {
      const { organizationId, id: tenantId, name } = h.alex;
      const login = { role: 'TENANT', organizationId, subjectId: 'login', name } as const;
      const { offer } = (await loadTenantHome(
        { ...login, tenantId, zone: where },
        sentAt,
        client,
      ))!;
      return [offer!.from, offer!.answered];
    };
    expect(await seen(zone)).toEqual(['2027-02-01', '2027-01-01']);
    expect(await seen()).toEqual(['2027-02-01', '2027-01-02']);
  });

  check('is the first day of a new lease where a home is free', async (client) => {
    const h = await stayLandlord(client, evening);
    const goesOn = await h.lives([h.alex], '2025-06-01', { term: 'MONTHLY' });
    const free = await h.home();
    const starts = async (now: string, unitId: string, where?: string) => {
      vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });
      try {
        return (await newLeaseDraft(h.organizationId, { unitId, zone: where }, client)).startDate;
      } finally {
        vi.useRealTimers();
      }
    };
    expect(await starts('2026-12-30T02:00:00Z', free, zone)).toBe(HERE);
    expect(await starts('2026-12-30T02:00:00Z', free)).toBe(UTC);
    // January is the last tenants' once its rent was due, and that goes by the day in UTC.
    expect(await starts('2027-01-02T02:00:00Z', goesOn.unitId, zone)).toBe('2027-02-01');
    expect(await starts('2027-01-02T02:00:00Z', goesOn.unitId)).toBe('2027-02-01');
  });

  check('is the day that a repair is written down for, and keeps its moment', async (client) => {
    const h = await stayLandlord(client, evening);
    const { organizationId, jordan } = h;
    const unitId = await h.home();
    const session = {
      ...{ organizationId, subjectId: jordan.id, name: jordan.name, role: 'MANAGER', areas: [] },
      zone,
    } as unknown as AuthSession;
    const { id } = await createRequestAsManager(
      session,
      { at: { unitId }, title: 'Leak', reportedOn: HERE },
      { client, now: evening },
    );
    const read = async () => (await getMaintenanceEditor(organizationId, id, client))!;
    const form = async (where?: string) => {
      const { reportedOn, finishedOn } = serializeMaintenanceEditor(await read(), {
        ...session,
        zone: where,
      });
      return { reportedOn, finishedOn };
    };
    const save = async (now: Date, change: object = {}) => {
      const { title, description, priority, updatedAt } = await read();
      await changeRepair(
        session,
        id,
        {
          ...{ title, description: description ?? '', priority, status: 'DONE' as const },
          ...{ ...(await form(zone)), finishedOn: undefined, ...change },
          updatedAt: updatedAt.toISOString(),
        },
        { client, now },
      );
      const { createdAt, completedAt } = await read();
      return [createdAt, completedAt];
    };
    // What is typed for today is now, though it is tomorrow in UTC.
    expect((await read()).createdAt).toEqual(evening);
    expect(await form(zone)).toEqual({ reportedOn: HERE, finishedOn: null });
    expect(await form()).toEqual({ reportedOn: UTC, finishedOn: null });
    const later = new Date('2026-12-30T04:00:00.000Z');
    expect(await save(later, { finishedOn: HERE })).toEqual([evening, later]);
    expect(await form(zone)).toEqual({ reportedOn: HERE, finishedOn: HERE });
    // Saved again on another day, both stay as they were.
    const next = new Date('2026-12-31T15:00:00.000Z');
    expect(await save(next, { ...(await form(zone)), title: 'Leak in the hall' })).toEqual([
      evening,
      later,
    ]);
    const noonOn = (day: string) => new Date(`${day}T12:00:00.000Z`);
    expect(await save(next, { reportedOn: '2026-12-27', finishedOn: '2026-12-28' })).toEqual([
      noonOn('2026-12-27'),
      noonOn('2026-12-28'),
    ]);
    // Put right on the day itself, both are now.
    expect(await save(later, { reportedOn: HERE, finishedOn: HERE })).toEqual([later, later]);
  });

  check('is the day that somebody applied, or had a report made', async (client) => {
    const h = await applied(client, evening);
    const id = await h.apply({ appliedAt: evening });
    const type = async (appliedOn: string, now: Date, where?: string) => {
      const data = new FormData();
      const typed = { name: 'Elena Vargas', home: h.unit.id, appliedOn };
      for (const [name, value] of Object.entries(typed)) data.append(name, value);
      const parsed = parseApplication(data, now, where);
      if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems));
      await changeApplication(h.organizationId, id, parsed.data, { client, now, zone: where });
      return (await h.see(id)).appliedAt;
    };
    const next = new Date('2026-12-31T15:00:00.000Z');
    expect(await type(HERE, next, zone)).toEqual(evening);
    // The day before, once it is read as a day in UTC.
    expect(await type(HERE, next)).toEqual(new Date(`${HERE}T12:00:00.000Z`));
    const facts = { income: null, credit: 742, background: null, evictions: null, agreed: true };
    const made = async (now: Date) => {
      await recordReport({ ...h.actor, zone }, id, { ...facts, madeOn: HERE }, { client, now });
      return (await h.see(id)).reports.map(({ completedAt }) => completedAt);
    };
    expect(await made(evening)).toEqual([evening]);
    // Saved again later that evening and two days after it, it was made when it was.
    expect(await made(new Date('2026-12-30T04:00:00.000Z'))).toEqual([evening]);
    expect(await made(next)).toEqual([evening]);
  });

  check('colors a home in Find like on Homes', async (client) => {
    const h = await stayLandlord(client, evening);
    await h.lives([h.alex], '2026-04-01', { endDate: d('2027-03-31'), term: 'FIXED' });
    const mark = async (now: string, where?: string) => {
      const who = { ...helper(h.organizationId, 'LEASING'), zone: where };
      return (await search(who, 'rivera', { client, now: new Date(now) })).people[0].mark;
    };
    // By the end of March, which counts as soon only from January on.
    expect(await mark('2027-01-01T02:00:00Z', zone)).toBe('soon');
    expect(await mark('2027-01-01T02:00:00Z')).toBe('ends');
  });
});
