import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { listText } from '@/lib/lease-create/format';
import { dateInput } from '@/lib/leases/core';
import {
  buildingPlace,
  EVERYWHERE,
  leasePlace,
  placeOf,
  type LeaseRules,
  type Rule,
  type RuleGroup,
  type RulePage,
  type RulePlaces,
} from './core';
import {
  byTitle,
  countsFor,
  homeWith,
  rentedHomes,
  ruleRow,
  rulesIn,
  textOf,
  type Rented,
  type Renter,
  type RuleRow,
} from './counts';
import { mailKey, mailRow, toldOf, type MailRow } from './told';

/** House rules as whoever manages the homes sees them: where each counts, and who has been told. */

type Options = {
  client?: PrismaClient;
  now?: Date;
  /** Emails can go out. */
  email: boolean;
};

const everywhere = 'All homes';
/** Older ones are still kept, only not shown. */
const MOST_REMOVED = 50;

const peopleOf = ({ tenants }: Rented) => listText(tenants.map(({ name }) => name));

/** Each stay once. A renewal that is signed goes on with the rules of the lease it renews. */
const oncePerStay = (homes: readonly Rented[]): Rented[] =>
  homes.filter(({ stay }, index) => homes.findIndex((one) => one.stay.includes(stay[0])) === index);

/** Everybody a rule counts for, each of them once. */
function rentersOf(rule: RuleRow, homes: readonly Rented[]): Renter[] {
  const found = new Map<string, Renter>();
  for (const home of homes)
    if (countsFor(rule, home))
      for (const one of home.tenants) {
        const before = found.get(one.id);
        if (!before || one.since < before.since) found.set(one.id, one);
      }
  return [...found.values()];
}

/** The emails that say what each of them says now. */
async function mailsOf(client: PrismaClient, organizationId: string, rules: readonly RuleRow[]) {
  const rows: MailRow[] = await client.emailDelivery.findMany({
    where: {
      organizationId,
      eventKey: { in: rules.map(({ id, version }) => mailKey(id, version)) },
    },
    select: mailRow,
  });
  const byKey = Map.groupBy(rows, ({ eventKey }) => eventKey);
  return ({ id, version }: RuleRow) => byKey.get(mailKey(id, version)) ?? [];
}

/** Named by the lease of a stay that counts today, whichever of them the rule was made for. */
const placeIn = (rule: RuleRow, homes: readonly Rented[]) => {
  const home = rule.leaseId && homes.find(({ stay }) => stay.includes(rule.leaseId!));
  return home ? leasePlace(home.id) : placeOf(rule);
};

/** Every rule of a landlord, by where it counts. Those for tenants who have left are left out. */
export async function loadRules(
  organizationId: string,
  { client = db, now = new Date(), email }: Options,
): Promise<RulePage> {
  const [all, homes, buildings] = await Promise.all([
    client.houseRule.findMany({
      where: { organizationId, removedAt: null },
      select: ruleRow,
    }),
    rentedHomes(client, organizationId, now),
    client.property.findMany({
      where: { organizationId },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      select: { id: true, name: true, archivedAt: true },
    }),
  ]);
  const removed = await client.houseRule.findMany({
    where: { organizationId, removedAt: { not: null } },
    orderBy: [{ removedAt: 'desc' }, { id: 'asc' }],
    take: MOST_REMOVED,
    select: ruleRow,
  });
  const mails = await mailsOf(client, organizationId, all);
  const stays = oncePerStay(homes);
  const groups = new Map<string, Rule[]>();
  for (const rule of all.sort(byTitle)) {
    const place = placeIn(rule, stays);
    const one: Rule = {
      ...textOf(rule),
      place,
      told: toldOf(rule, rentersOf(rule, homes), mails(rule), now),
    };
    groups.set(place, [...(groups.get(place) ?? []), one]);
  }
  const group = (place: string, name: string, people = ''): RuleGroup[] => {
    const rules = groups.get(place);
    return rules ? [{ place, name, people, rules }] : [];
  };
  const homesIn = (propertyId: string) => stays.filter((home) => home.propertyId === propertyId);
  const nameOf = (rule: RuleRow) => {
    if (rule.propertyId) return buildings.find(({ id }) => id === rule.propertyId)?.name;
    return rule.leaseId ? homes.find(({ stay }) => stay.includes(rule.leaseId!))?.home : everywhere;
  };
  return {
    groups: [
      ...group(EVERYWHERE, everywhere),
      ...buildings.flatMap(({ id, name }) => [
        ...group(buildingPlace(id), name),
        ...homesIn(id).flatMap((home) => group(leasePlace(home.id), home.home, peopleOf(home))),
      ]),
    ],
    places: buildings
      .filter(({ archivedAt }) => !archivedAt)
      .map(({ id, name }) => ({ id, name, homes: homesIn(id).map(choice) })),
    // One for tenants who have left counts for nobody, put back or not.
    removed: removed.flatMap((rule) => {
      const name = nameOf(rule);
      const { id, title, removedAt } = rule;
      return name ? [{ id, title, name, removedAt: removedAt!.toISOString() }] : [];
    }),
    email,
    today: dateInput(now),
  };
}

const choice = (home: Rented): RulePlaces[number]['homes'][number] => ({
  leaseId: home.id,
  name: home.home,
  people: peopleOf(home),
});

/** The rules of one lease. Null where it has none and never will: it is over. */
export async function loadLeaseRules(
  organizationId: string,
  leaseId: string,
  { client = db, now = new Date(), email }: Options,
): Promise<LeaseRules | null> {
  const home = await homeWith(client, organizationId, leaseId, now);
  if (!home) return null;
  const rows = await rulesIn(client, organizationId, home);
  const [mails, homes] = await Promise.all([
    mailsOf(client, organizationId, rows),
    // Who else has been told of a rule that others have as well.
    rows.length ? rentedHomes(client, organizationId, now) : [],
  ]);
  return {
    rules: rows.map((rule) => ({
      ...textOf(rule),
      place: rule.leaseId ? leasePlace(home.id) : placeOf(rule),
      told: toldOf(rule, rentersOf(rule, homes), mails(rule), now),
    })),
    places: [{ id: home.propertyId, name: home.building, homes: [choice(home)] }],
    email,
    today: dateInput(now),
  };
}
