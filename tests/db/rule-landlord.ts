import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { vi } from 'vitest';
import type { Person } from '@/lib/auth/person';
import type { OpenChannel } from '@/lib/mail/channel';
import type { ReminderTransport } from '@/lib/notifications/reminder-transport';
import { EVERYWHERE, buildingPlace, leasePlace, whereOf } from '@/lib/rules/core';
import { loadLeaseRules, loadRules } from '@/lib/rules/load';
import type { RuleInput } from '@/lib/rules/input';
import { sendRuleMails } from '@/lib/rules/news';
import { putBackRule, removeRule, saveRule, tellRule } from '@/lib/rules/store';
import type { NewFile } from '@/lib/storage/attached';
import { d } from './landlord';
import { stayLandlord } from './stay-landlord';

const MINUTE = 60_000;
export const ORIGIN = 'https://rent.example.test';

/** A mail server that takes everything, until it is told otherwise. */
export function mailServer(mode: 'live' | 'sandbox' = 'live') {
  const send = vi.fn<ReminderTransport['send']>(async () => ({ status: 'ACCEPTED' }));
  const channel: OpenChannel = {
    mode,
    origin: ORIGIN,
    transport: {
      name: mode === 'live' ? 'smtp' : 'mock',
      send,
    } as unknown as ReminderTransport,
  };
  return { send, channel };
}

/**
 * A landlord with house rules. In Maple Court, Alex lives in 101, and Dana and Kim share 102. Sam
 * lives in Oak Row. All of them came long before `now`.
 */
export async function ruleLandlord(client: PrismaClient, now: Date) {
  const landlord = await stayLandlord(client, now);
  const { organizationId, storage, jordan, alex, resident } = landlord;
  const lives = (
    who: Pick<Person, 'id'>[],
    starts: string,
    over: Partial<Prisma.LeaseUncheckedCreateInput> = {},
  ) => landlord.lives(who, starts, { createdAt: d('2026-08-01'), ...over });
  const dana = await resident('Dana Das');
  const kim = await resident('Kim Lee');
  const sam = await resident('Sam Castillo');
  const own = await lives([alex], '2026-09-01');
  const shared = await lives([dana, kim], '2026-09-01');
  const oak = await client.property.create({
    data: {
      ...{ organizationId, name: 'Oak Row', type: 'MULTI_UNIT', street: '7 Oak Row' },
      ...{ city: 'Austin', state: 'TX', postalCode: '78702' },
    },
  });
  const there = await client.unit.create({
    data: { organizationId, propertyId: oak.id, number: '1', status: 'OCCUPIED' },
  });
  const away = await lives([sam], '2026-09-01', { unitId: there.id });
  const { propertyId } = await client.unit.findUniqueOrThrow({ where: { id: own.unitId } });

  const after = (minutes: number) => new Date(now.getTime() + minutes * MINUTE);
  type Written = Partial<Omit<RuleInput, 'where' | 'startsOn'>> & {
    place?: string;
    from?: string;
    files?: NewFile[];
    key?: string;
  };
  /** As it is written on the form: a rule for everybody that counts in a month, unless it says otherwise. */
  const save = (id: string | null, written: Written = {}, minutes = 0) => {
    const { place = EVERYWHERE, from = '2027-01-27', files = [], key = randomUUID() } = written;
    return saveRule(
      jordan,
      id,
      {
        title: written.title ?? 'Quiet hours',
        text: written.text ?? 'No loud music after 10 PM.',
        where: whereOf(place)!,
        startsOn: d(from),
        keep: written.keep ?? [],
        tell: written.tell ?? true,
      },
      { files, key },
      { client, storage, now: after(minutes) },
    );
  };
  const add = (written?: Written, minutes = 0) => save(null, written, minutes);
  const remove = (id: string, minutes = 0, tell = true) =>
    removeRule(jordan, id, { tell }, { client, now: after(minutes) });
  const putBack = (id: string, minutes = 0) =>
    putBackRule(jordan, id, { client, now: after(minutes) });
  const tell = (id: string, minutes = 0) => tellRule(jordan, id, { client, now: after(minutes) });

  const page = (minutes = 0) =>
    loadRules(organizationId, { client, now: after(minutes), email: true });
  const ofLease = (leaseId: string, minutes = 0) =>
    loadLeaseRules(organizationId, leaseId, { client, now: after(minutes), email: true });
  /** The rules on the page, place by place. */
  const listed = async (minutes = 0) =>
    (await page(minutes)).groups.map(
      ({ name, rules }) => `${name}: ${rules.map(({ title }) => title).join(', ')}`,
    );
  /** What became of telling tenants. */
  const told = async (id: string, minutes = 0) =>
    (await page(minutes)).groups.flatMap(({ rules }) => rules).find((rule) => rule.id === id)!.told;
  /** What a lease's activity says about rules, the first first. */
  const activity = async (leaseId: string) =>
    (
      await client.leaseEvent.findMany({
        where: { leaseId, kind: 'NOTE' },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      })
    ).map(({ message }) => message);

  /** They sign a lease in the app, so many minutes after `now`. */
  const signs = async ({ id: tenantId, name, email }: typeof alex, leaseId: string, at: number) => {
    const { userId } = await client.tenant.findUniqueOrThrow({ where: { id: tenantId } });
    const who = { fullName: name, email, phone: '(512) 555-0100' };
    const party = {
      ...{ role: 'TENANT', tenantId, userId: userId! },
      ...{ expectedName: name, expectedEmail: email },
    };
    const { id: agreementId } = await client.leaseAgreement.create({
      data: {
        ...{ organizationId, leaseId, version: 1, snapshotHash: 'a'.repeat(64) },
        ...{ snapshot: { parties: [party] }, parties: { create: party } },
      },
    });
    await client.leaseAgreementParty.updateMany({
      where: { agreementId },
      data: {
        ...{ signedAt: after(at), ...who, consent: true, consentVersion: '1' },
        ...{ authenticatedSubjectId: userId, authenticatedEmail: email },
        ...{ authenticationVersion: 1, sessionIssuedAt: 1 },
      },
    });
  };

  const mail = mailServer();
  const names = new Map(
    [alex, dana, kim, sam].map(({ name, email }) => [email, name.split(' ')[0]]),
  );
  const nameOf = (address: string) =>
    names.get(address) ?? address.split('.')[0].replace(/^./, (letter) => letter.toUpperCase());
  /** Sends what is due so many minutes after `now`, and says what has left: "Alex: New house rule: …". */
  const round = async (minutes: number, { channel, send } = mail) => {
    send.mockClear();
    const begun = new Date();
    await sendRuleMails(organizationId, channel, { client, now: after(minutes) });
    // They are dated by the real clock.
    await client.emailDelivery.updateMany({
      where: { organizationId, sentAt: { gte: begun, lte: new Date() } },
      data: { sentAt: after(minutes) },
    });
    return send.mock.calls
      .map(([{ recipient, subject }]) => `${nameOf(recipient)}: ${subject}`)
      .sort();
  };
  return {
    ...landlord,
    ...{ lives, dana, kim, sam, own, shared, away, propertyId, oakId: oak.id },
    ...{ after, save, add, remove, putBack, tell, page, ofLease, listed, told, activity },
    ...{ signs, mail, round },
    places: {
      maple: buildingPlace(propertyId),
      oak: buildingPlace(oak.id),
      own: leasePlace(own.id),
      shared: leasePlace(shared.id),
      away: leasePlace(away.id),
    },
  };
}
export type RuleLandlord = Awaited<ReturnType<typeof ruleLandlord>>;
