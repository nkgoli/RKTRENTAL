import { Prisma, type PrismaClient } from '@prisma/client';
import type { Person } from '@/lib/auth/person';
import { db } from '@/lib/db/client';
import { firstName } from '@/lib/homes/look';
import { byNumber, homeName, homeNo } from '@/lib/homes/plan';
import {
  activeLeases,
  currentLease,
  currentPerHome,
  isFormerLease,
  isTakenOver,
  nextStart,
  runningLease,
  runsThrough,
} from '@/lib/leases/current';
import { homeLeases } from '@/lib/ledger/store';
import { mailStatus } from '@/lib/mail/status';
import { noticeRecipients } from '@/lib/notifications/notices';
import { dayIn } from '@/lib/reader-day';
import {
  beginning,
  idsOf,
  membersFrom,
  membersOf,
  ROWS,
  type Everyone,
  type Household,
  type Inbox,
  type Notice,
  type Opened,
  type People,
  type Reach,
  type Row,
  type Said,
  type Shared,
  type Talker,
  type Thread,
  type Waiting,
} from './core';
import { mayWrite } from './store';

type Client = PrismaClient;
type Options = {
  client?: Client;
  now?: Date;
  /** Whether emails go out at all. Asked only for somebody who can't sign in. */
  mails?: () => Promise<boolean>;
};
type Reader = Pick<Person, 'organizationId' | 'side' | 'id'>;

/** So many messages of one at a time. */
export const PAGE = 50;

/** What the email about a message is remembered by. It says what came before that one, too. */
export const mailKey = (conversationId: string, number: number) =>
  `message:${conversationId}:${number}`;

type Who = {
  name: string;
  email: string | null;
  emailRemindersEnabled: boolean;
  user: { email: string; emailNotificationsEnabled: boolean; passwordHash: string | null } | null;
};
const who = {
  select: {
    id: true,
    name: true,
    phone: true,
    email: true,
    emailRemindersEnabled: true,
    user: { select: { email: true, emailNotificationsEnabled: true, passwordHash: true } },
  },
} satisfies Prisma.TenantDefaultArgs;

const addressOf = ({ email, user }: Who) => (email || user?.email || '').trim().toLowerCase();
const hasLogin = ({ user }: Who) => Boolean(user?.passwordHash);

/** How each of them is reached. */
async function reachOf(
  tenants: readonly Who[],
  { mails = async () => true }: Options,
): Promise<(one: Who) => Reach> {
  const written = tenants.some((one) => !hasLogin(one)) && (await mails());
  return (one) =>
    hasLogin(one) ? 'app' : written && noticeRecipients([one]).length ? 'email' : 'none';
}

const words = {
  id: true,
  side: true,
  by: true,
  byId: true,
  text: true,
  everyoneAt: true,
  sendKey: true,
  createdAt: true,
  files: {
    select: { id: true, name: true, sizeBytes: true, kind: true },
    orderBy: { sortOrder: 'asc' },
  },
} satisfies Prisma.MessageSelect;

function saidBy(
  { side, id }: Reader,
  {
    byId,
    sendKey,
    createdAt,
    files,
    ...message
  }: Prisma.MessageGetPayload<{ select: typeof words }>,
  number: number,
): Said {
  const mine = message.side === side && byId === id;
  return {
    ...message,
    number,
    mine,
    key: mine ? sendKey : null,
    at: createdAt.toISOString(),
    files: files.map(({ kind, sizeBytes, ...file }) => ({
      ...file,
      sizeBytes: Number(sizeBytes),
      photo: kind === 'PHOTO',
    })),
  };
}

/** The home that everybody of a conversation is on the lease of, or all of them; else the last one. */
export async function sharedHomes(
  organizationId: string,
  conversations: readonly string[],
  { client = db, now = new Date() }: Options,
): Promise<Map<string, Shared>> {
  const ids = [...new Set(conversations.flatMap(idsOf))];
  if (!ids.length) return new Map();
  const people = { some: { tenantId: { in: ids } } };
  const leases = await client.lease.findMany({
    where: { organizationId, OR: [{ tenants: people }, { formerTenants: people }] },
    orderBy: [{ startDate: 'desc' }, { id: 'asc' }],
    select: {
      unitId: true,
      status: true,
      startDate: true,
      endDate: true,
      term: true,
      moveOutDate: true,
      tenants: { select: { tenantId: true } },
      formerTenants: { select: { tenantId: true, leftOn: true } },
      unit: {
        select: {
          number: true,
          isImplicit: true,
          property: { select: { name: true } },
          leases: homeLeases,
        },
      },
    },
  });
  return new Map(
    conversations.flatMap((members): [string, Shared][] => {
      const of = idsOf(members);
      const isOneOf = ({ tenantId }: { tenantId: string }) => of.includes(tenantId);
      const theirs = leases.filter(({ tenants }) => tenants.filter(isOneOf).length === of.length);
      // Of those who lived there together, some can have left before the others.
      const were = leases.flatMap((lease) => {
        const gone = lease.formerTenants.filter(isOneOf);
        const here = lease.tenants.filter(isOneOf);
        if (new Set([...gone, ...here].map(({ tenantId }) => tenantId)).size < of.length) return [];
        const over =
          isFormerLease(lease, now) || (lease.status === 'ACTIVE' && isTakenOver(lease, now));
        if (!gone.length && !over) return [];
        const days = [
          ...gone.map(({ leftOn }) => leftOn.getTime()),
          ...(over ? [(runsThrough(lease, nextStart(lease)) ?? now).getTime()] : []),
        ];
        return [{ lease, until: Math.min(...days) }];
      });
      const named = (homes: typeof leases, left: boolean): [string, Shared][] => {
        const all = homes
          .map(({ unitId, unit }) => ({ unitId, name: homeName(unit), no: homeNo(unit) }))
          .sort((a, b) => byNumber.compare(a.name, b.name));
        const name = all.map(({ name }) => name).join(', ');
        return [[members, { ...all[0], name, no: all.length > 1 ? '' : all[0].no, left }]];
      };
      const active = theirs.filter(
        (lease) => lease.status === 'ACTIVE' && !isTakenOver(lease, now),
      );
      if (active.length) return named(currentPerHome(active, now), false);
      const draft = theirs.find(({ status }) => status === 'DRAFT');
      if (draft) return named([draft], false);
      const [last] = were.sort((a, b) => b.until - a.until);
      return last ? named([last.lease], true) : [];
    }),
  );
}

async function namesOf(
  organizationId: string,
  conversations: readonly string[],
  client: Client,
): Promise<(members: string) => string[]> {
  const tenants = await client.tenant.findMany({
    where: { organizationId, id: { in: [...new Set(conversations.flatMap(idsOf))] } },
    select: { id: true, name: true },
  });
  const names = new Map(tenants.map(({ id, name }) => [id, name]));
  return (members) => idsOf(members).flatMap((id) => names.get(id) ?? []);
}

type Line = {
  members: string;
  unread: boolean;
  side: Said['side'];
  by: string;
  byId: string;
  text: string;
  at: Date;
  files: number;
  photos: number;
};
/** No list shows more of a message than this. */
const line = Prisma.sql`
  m."side"::text AS "side", m."by", m."byId", LEFT(m."text", 400) AS "text", m."createdAt" AS "at",
  (SELECT COUNT(*)::int FROM "Document" d WHERE d."messageId" = m.id) AS "files",
  (SELECT COUNT(*)::int FROM "Document" d WHERE d."messageId" = m.id AND d."kind" = 'PHOTO') AS "photos"`;

/** Something waits for somebody on the team, until one of them has answered. */
const waits = Prisma.sql`(
  c."asked" > GREATEST(c."answered", COALESCE(r."seen", 0)) OR COALESCE(r."unread", false)
)`;

/** The conversations of a landlord. What went to a whole building is listed by itself. */
async function landlordLines(
  { organizationId, id }: Reader,
  client: Client,
  { take, unread = false }: { take: number; unread?: boolean },
) {
  // What waits for an answer is what they wrote, whatever has been written since.
  const shown = unread ? Prisma.sql`c."asked"` : Prisma.sql`GREATEST(c."asked", c."answered")`;
  return client.$queryRaw<Line[]>`
    SELECT c."members", ${waits} AS "unread", ${line}
    FROM "Conversation" c
    JOIN "ConversationMessage" p ON p."conversationId" = c.id AND p."number" = ${shown}
    JOIN "Message" m ON m.id = p."messageId"
    LEFT JOIN "ConversationReader" r ON r."conversationId" = c.id AND r."userId" = ${id}
    WHERE c."organizationId" = ${organizationId} AND c."lastAt" IS NOT NULL
      ${unread ? Prisma.sql`AND ${waits}` : Prisma.empty}
    ORDER BY c."lastAt" DESC, c.id
    LIMIT ${take}`;
}

/** Whose words they are, where that isn't clear from the line itself. */
const byOf = ({ side, id }: Reader, line: Pick<Line, 'side' | 'by' | 'byId'>, alone: boolean) =>
  line.side === side && line.byId === id
    ? 'You'
    : alone && line.side === 'TENANT'
      ? null
      : firstName(line.by);

async function landlordRows(
  reader: Reader,
  take: number,
  options: Options,
): Promise<Pick<Inbox, 'rows' | 'notices' | 'more'>> {
  const { client = db } = options;
  const { organizationId } = reader;
  const [lines, sent] = await Promise.all([
    landlordLines(reader, client, { take: take + 1 }),
    client.message.findMany({
      where: { organizationId, everyoneAt: { not: null } },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: take + 1,
      select: { ...words, _count: { select: { places: true } } },
    }),
  ]);
  // The newest of both together.
  const times = [...lines.map(({ at }) => at), ...sent.map(({ createdAt }) => createdAt)];
  const more = times.length > take;
  const oldest = more ? times.sort((a, b) => b.getTime() - a.getTime())[take - 1] : null;
  const shown = lines.filter(({ at }) => !oldest || at >= oldest);
  const all = shown.map(({ members }) => members);
  const [homes, names] = await Promise.all([
    sharedHomes(organizationId, all, options),
    namesOf(organizationId, all, client),
  ]);
  return {
    more,
    rows: shown.map((one): Row => {
      const { members, unread, at } = one;
      return {
        members,
        names: names(members),
        home: homes.get(members)?.name ?? null,
        no: homes.get(members)?.no ?? '',
        unread,
        at: at.toISOString(),
        by: byOf(reader, one, !members.includes(',')),
        text: beginning(one.text, one.files, one.photos),
      };
    }),
    notices: sent
      .filter(({ createdAt }) => !oldest || createdAt >= oldest)
      .map((one): Notice => ({
        id: one.id,
        building: one.everyoneAt!,
        homes: one._count.places,
        at: one.createdAt.toISOString(),
        by: byOf(reader, one, true),
        text: beginning(
          one.text,
          one.files.length,
          one.files.filter(({ kind }) => kind === 'PHOTO').length,
        ),
      })),
  };
}

/** The conversations of a tenant, and where they can begin one: with whom they live, and alone. */
async function tenantRows(reader: Reader, options: Options): Promise<Row[]> {
  const { client = db, now = new Date() } = options;
  const { organizationId, id } = reader;
  const [lines, leases] = await Promise.all([
    client.$queryRaw<Line[]>`
      SELECT c."members", c."count" > t."seen" AS "unread", ${line}
      FROM "ConversationTenant" t
      JOIN "Conversation" c ON c.id = t."conversationId"
      JOIN "ConversationMessage" p ON p."conversationId" = c.id AND p."number" = c."count"
      JOIN "Message" m ON m.id = p."messageId"
      WHERE t."tenantId" = ${id} AND t."organizationId" = ${organizationId}
      ORDER BY m."createdAt" DESC, c.id`,
    client.lease.findMany({
      where: { organizationId, status: 'ACTIVE', tenants: { some: { tenantId: id } } },
      select: {
        unitId: true,
        startDate: true,
        endDate: true,
        term: true,
        tenants: { select: { tenantId: true } },
        unit: { select: { leases: activeLeases } },
      },
    }),
  ]);
  const lease = currentLease(
    leases.filter((one) => !isTakenOver(one, now)),
    now,
  );
  const begun = lines.map(({ members }) => members);
  const others = [membersOf(lease?.tenants.map(({ tenantId }) => tenantId) ?? []), id].filter(
    (members, index, all) => members && !begun.includes(members) && all.indexOf(members) === index,
  );
  const names = await namesOf(organizationId, [...begun, ...others], client);
  const own = names(id)[0];
  const besides = (members: string) => {
    const all = names(members);
    // Two in one home can have the same name.
    const at = members === id ? 0 : all.indexOf(own);
    return all.filter((_, index) => index !== at);
  };
  return [
    ...lines.map((one) => ({
      members: one.members,
      names: besides(one.members),
      home: null,
      no: '',
      unread: one.unread,
      at: one.at.toISOString(),
      by: byOf(reader, one, false),
      text: beginning(one.text, one.files, one.photos),
    })),
    ...others.map((members) => ({
      members,
      names: besides(members),
      home: null,
      no: '',
      unread: false,
      at: null,
      by: null,
      text: '',
    })),
  ];
}

/** What became of the emails about what a landlord wrote, by the number of the message. */
async function mailsAbout(
  organizationId: string,
  conversationId: string,
  numbers: readonly number[],
  client: Client,
) {
  if (!numbers.length) return [];
  const rows = await client.emailDelivery.findMany({
    where: {
      organizationId,
      eventKey: { in: numbers.map((number) => mailKey(conversationId, number)) },
    },
    select: {
      id: true,
      eventKey: true,
      recipient: true,
      status: true,
      sentAt: true,
      errorCode: true,
    },
  });
  return rows.map((row) => ({ ...row, number: Number(row.eventKey.split(':').at(-1)) }));
}

/**
 * A conversation, or the empty page where it can begin. Null when it isn't theirs to see. With
 * `before` it is only what was written earlier than the message with that number.
 */
export async function loadThread(
  reader: Reader,
  asked: string,
  { before, ...options }: Options & { before?: number } = {},
): Promise<Thread | null> {
  const { client = db } = options;
  const members = membersFrom(asked);
  const { organizationId, side, id } = reader;
  const landlord = side === 'LANDLORD';
  const found = await client.conversation.findFirst({
    where: {
      organizationId,
      members,
      ...(!landlord && { tenants: { some: { tenantId: id } } }),
    },
    select: {
      id: true,
      count: true,
      asked: true,
      answered: true,
      tenants: { select: { seen: true, tenant: who } },
      readers: { where: { userId: landlord ? id : '' }, select: { seen: true, unread: true } },
      messages: {
        where: before === undefined ? {} : { number: { lt: before } },
        orderBy: { number: 'desc' },
        take: PAGE,
        select: { number: true, message: { select: words } },
      },
    },
  });
  if (!found && !(await mayWrite(reader, members, client))) return null;
  const inIt =
    found?.tenants ??
    (
      await client.tenant.findMany({
        where: { organizationId, id: { in: idsOf(members) } },
        ...who,
      })
    ).map((tenant) => ({ seen: 0, tenant }));
  inIt.sort((a, b) => (a.tenant.id < b.tenant.id ? -1 : 1));
  const messages = (found?.messages ?? [])
    .map(({ number, message }) => saidBy(reader, message, number))
    .reverse();
  if (!landlord)
    return {
      members,
      names: inIt.flatMap(({ tenant }) => (tenant.id === id ? [] : tenant.name)),
      home: null,
      people: [],
      messages,
      unread: Boolean(
        found && found.count > found.tenants.find(({ tenant }) => tenant.id === id)!.seen,
      ),
    };
  const own = messages.flatMap(({ side, number }) => (side === 'LANDLORD' ? number : []));
  const [homes, reach, mails] = await Promise.all([
    sharedHomes(organizationId, [members], options),
    reachOf(
      inIt.map(({ tenant }) => tenant),
      options,
    ),
    found ? mailsAbout(organizationId, found.id, own, client) : [],
  ]);
  const people = inIt.map(({ seen, tenant }): Talker => {
    const address = addressOf(tenant);
    const mail = mails
      .filter(({ recipient }) => recipient === address)
      .sort((a, b) => b.number - a.number)[0];
    return {
      id: tenant.id,
      name: tenant.name,
      phone: tenant.phone,
      reach: reach(tenant),
      seen,
      // An email about an earlier one says nothing about the newest.
      mail: mail && mail.number >= own.at(-1)! ? mailStatus(mail) : null,
    };
  });
  const [read] = found?.readers ?? [];
  return {
    members,
    names: people.map(({ name }) => name),
    home: homes.get(members) ?? null,
    people,
    messages,
    unread: Boolean(
      found && (read?.unread || found.asked > Math.max(found.answered, read?.seen ?? 0)),
    ),
  };
}

/** A message to a whole building, with who has read it. */
async function loadEveryone(
  reader: Reader,
  id: string,
  options: Options,
): Promise<Everyone | null> {
  const { client = db } = options;
  const { organizationId } = reader;
  const found = await client.message.findFirst({
    where: { id, organizationId, everyoneAt: { not: null } },
    select: {
      ...words,
      places: {
        select: {
          number: true,
          conversation: {
            select: { members: true, tenants: { select: { seen: true, tenant: who } } },
          },
        },
      },
    },
  });
  if (!found) return null;
  const { places, ...message } = found;
  const [homes, reach] = await Promise.all([
    sharedHomes(
      organizationId,
      places.map(({ conversation }) => conversation.members),
      options,
    ),
    reachOf(
      places.flatMap(({ conversation }) => conversation.tenants.map(({ tenant }) => tenant)),
      options,
    ),
  ]);
  return {
    said: saidBy(reader, message, 0),
    homes: places
      .map(({ number, conversation: { members, tenants } }) => ({
        members,
        names: tenants.map(({ tenant }) => tenant.name).sort(byNumber.compare),
        home: homes.get(members)?.name ?? null,
        no: homes.get(members)?.no ?? '',
        seen: tenants.some(({ seen }) => seen >= number),
        reached: tenants.some(({ tenant }) => reach(tenant) !== 'none'),
      }))
      .sort(
        (a, b) =>
          byNumber.compare(a.home ?? '', b.home ?? '') || byNumber.compare(a.members, b.members),
      ),
  };
}

/** Everybody a landlord can write to: home by home, then who has none. */
export async function loadPeople(
  organizationId: string,
  { client = db, now = new Date() }: Options = {},
): Promise<People> {
  const tenant = { select: { id: true, name: true } };
  const [properties, tenants] = await Promise.all([
    client.property.findMany({
      where: { organizationId, units: { some: { leases: { some: { status: 'ACTIVE' } } } } },
      select: {
        id: true,
        name: true,
        units: {
          select: {
            number: true,
            isImplicit: true,
            leases: {
              where: { status: 'ACTIVE' },
              select: {
                unitId: true,
                startDate: true,
                endDate: true,
                term: true,
                tenants: {
                  orderBy: [{ isPrimary: 'desc' }, { tenantId: 'asc' }],
                  select: { tenant },
                },
              },
            },
          },
        },
      },
    }),
    client.tenant.findMany({ where: { organizationId }, select: tenant.select }),
  ]);
  const buildings = properties.map(({ id, name, units }) => ({
    id,
    name,
    homes: units
      .sort((a, b) => byNumber.compare(a.number, b.number))
      .flatMap((unit): Household[] => {
        const lease = currentLease(unit.leases, now);
        const people = lease?.tenants.map(({ tenant }) => tenant) ?? [];
        return people.length
          ? [
              {
                members: membersOf(people.map(({ id }) => id)),
                people,
                home: homeName({ ...unit, property: { name } }),
                no: homeNo(unit),
                living: Boolean(runningLease(unit.leases, now)),
                left: false,
              },
            ]
          : [];
      }),
  }));
  const housed = new Set(
    buildings.flatMap(({ homes }) => homes.flatMap(({ people }) => people.map(({ id }) => id))),
  );
  const others = tenants.filter(({ id }) => !housed.has(id));
  const homes = await sharedHomes(
    organizationId,
    others.map(({ id }) => id),
    { client, now },
  );
  return {
    buildings: buildings
      .filter(({ homes }) => homes.length)
      .sort((a, b) => byNumber.compare(a.name, b.name)),
    others: others
      .map((one) => {
        const home = homes.get(one.id);
        return {
          members: one.id,
          people: [one],
          home: home?.name ?? null,
          no: home?.no ?? '',
          living: false,
          left: home?.left ?? false,
        };
      })
      .sort((a, b) => byNumber.compare(a.people[0].name, b.people[0].name)),
  };
}

/** What somebody sees of their conversations: the list of them, and what is open beside it. */
export async function loadInbox(
  reader: Reader,
  { members, sent, people = false }: Opened = {},
  { rows: take = ROWS, ...options }: Options & { rows?: number } = {},
): Promise<Inbox> {
  if (reader.side === 'TENANT') {
    const rows = await tenantRows(reader, options);
    const open = members ? await loadThread(reader, members, options) : null;
    return {
      rows,
      notices: [],
      more: false,
      // Nobody has to choose before there is something to see.
      thread: open ?? (await loadThread(reader, rows[0].members, options)),
      everyone: null,
      people: null,
    };
  }
  const [list, thread, everyone, all] = await Promise.all([
    landlordRows(reader, take, options),
    members ? loadThread(reader, members, options) : null,
    sent ? loadEveryone(reader, sent, options) : null,
    people ? loadPeople(reader.organizationId, options) : null,
  ]);
  return { ...list, thread, everyone, people: all };
}

/** How many conversations wait for somebody. */
export async function unreadCount(
  { organizationId, side, id }: Reader,
  client: Pick<PrismaClient, '$queryRaw'> = db,
): Promise<number> {
  const [{ count }] =
    side === 'TENANT'
      ? await client.$queryRaw<{ count: number }[]>`
          SELECT COUNT(*)::int AS "count" FROM "ConversationTenant" t
          JOIN "Conversation" c ON c.id = t."conversationId"
          WHERE t."tenantId" = ${id} AND t."organizationId" = ${organizationId}
            AND c."count" > t."seen"`
      : await client.$queryRaw<{ count: number }[]>`
          SELECT COUNT(*)::int AS "count" FROM "Conversation" c
          LEFT JOIN "ConversationReader" r ON r."conversationId" = c.id AND r."userId" = ${id}
          WHERE c."organizationId" = ${organizationId} AND ${waits}`;
  return count;
}

/** Those that wait for somebody on the team, the newest first. */
export async function loadWaiting(
  reader: Pick<Person, 'organizationId' | 'id'>,
  options: Options & { take?: number; zone?: string } = {},
): Promise<Waiting[]> {
  const { client = db, take = 50, zone } = options;
  const { organizationId } = reader;
  const lines = await landlordLines({ ...reader, side: 'LANDLORD' }, client, {
    take,
    unread: true,
  });
  if (!lines.length) return [];
  const all = lines.map(({ members }) => members);
  const [homes, names] = await Promise.all([
    sharedHomes(organizationId, all, options),
    namesOf(organizationId, all, client),
  ]);
  return lines.map(({ members, by, text, files, photos, at }) => ({
    members,
    names: names(members),
    home: homes.get(members) ?? null,
    by,
    text: beginning(text, files, photos),
    at: at.toISOString(),
    day: dayIn(zone, at),
  }));
}
