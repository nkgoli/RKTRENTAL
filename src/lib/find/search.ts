import type { PrismaClient } from '@prisma/client';
import { may, mayOpen, type Viewer } from '@/lib/auth/areas';
import { db } from '@/lib/db/client';
import { allHomes, faceOf, looksOf, type Mark } from '@/lib/homes/look';
import { loadHomes } from '@/lib/homes/load';
import type { Home } from '@/lib/homes/types';
import { activeLeases, isTakenOver } from '@/lib/leases/current';
import { todayIn } from '@/lib/reader-day';
import { listedFor } from '@/lib/storage/lists';

/** One thing that was found: a home's number in its colour, what it is, and where it leads. */
export type Hit = {
  key: string;
  /** On its plate; a home without a number and everything else shows a drawing. */
  no: string;
  mark: Mark;
  icon: 'home' | 'homes' | 'user' | 'form' | 'file';
  title: string;
  sub: string;
  href: string;
  /** Opens beside the page instead of in its place. */
  tab?: boolean;
};
export type Found = {
  people: Hit[];
  homes: Hit[];
  files: Hit[];
  /** The home that was meant, when there is only one: a payment or a repair can be added to it. */
  one: { id: string; name: string; lives: boolean } | null;
};
export const NOTHING: Found = { people: [], homes: [], files: [], one: null };

const LIMIT = 5;
const insensitive = 'insensitive' as const;
/** A home opens beside the others; anybody else has a page. */
const openHome = (id: string) => `/properties?home=${id}`;

/**
 * People, homes and files whose names have every word somebody typed. Only what they can open is
 * looked for.
 */
export async function search(
  who: Viewer,
  typed: string,
  { now = new Date(), client = db }: { now?: Date; client?: PrismaClient } = {},
): Promise<Found> {
  const { organizationId } = who;
  const leasing = may(who, 'LEASING');
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
  if (!words.length) return NOTHING;
  // What stands for any letters in the database is a letter like the others here.
  const has = (word: string) => ({
    contains: word.replace(/[\\%_]/g, '\\$&'),
    mode: insensitive,
  });
  const digits = typed.replace(/\D/g, '');
  const named = { AND: words.map((word) => ({ name: has(word) })) };
  const [tenants, applicants, owners, buildings, documents, templates] = await Promise.all([
    client.tenant.findMany({
      where: {
        organizationId,
        // Whoever moved out is only found on their own page.
        ...(!leasing && { leases: { some: { lease: { status: 'ACTIVE' } } } }),
        OR: [
          named,
          { email: has(typed) },
          ...(digits.length > 3 ? [{ phone: { contains: digits } }] : []),
        ],
      },
      select: {
        id: true,
        name: true,
        leases: {
          where: { lease: { status: 'ACTIVE' } },
          select: {
            lease: {
              select: { unitId: true, startDate: true, unit: { select: { leases: activeLeases } } },
            },
          },
          orderBy: { lease: { startDate: 'asc' } },
        },
      },
      orderBy: { name: 'asc' },
      take: 40,
    }),
    leasing
      ? client.application.findMany({
          where: {
            organizationId,
            status: { in: ['SUBMITTED', 'SCREENING', 'REVIEW'] },
            promotedTenantId: null,
            AND: words.map((word) => ({ applicantName: has(word) })),
          },
          select: {
            id: true,
            applicantName: true,
            unit: {
              select: { number: true, isImplicit: true, property: { select: { name: true } } },
            },
          },
          orderBy: { appliedAt: 'desc' },
          take: LIMIT,
        })
      : [],
    mayOpen(who, '/owners')
      ? client.user.findMany({
          where: { organizationId, role: 'OWNER', ...named },
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
          take: LIMIT,
        })
      : [],
    client.property.findMany({
      where: { organizationId, archivedAt: null },
      select: {
        id: true,
        name: true,
        street: true,
        units: {
          where: { status: { not: 'ARCHIVED' } },
          select: { id: true, number: true, isImplicit: true },
        },
      },
      orderBy: { name: 'asc' },
    }),
    leasing
      ? client.document.findMany({
          where: {
            organizationId,
            kind: { notIn: ['PHOTO', 'ID', 'RECEIPT'] },
            ...listedFor(who),
            ...named,
          },
          select: { id: true, name: true, unitId: true, lease: { select: { unitId: true } } },
          orderBy: { createdAt: 'desc' },
          take: LIMIT,
        })
      : [],
    leasing
      ? client.leaseTemplate.findMany({
          where: { organizationId, archivedAt: null, ...named },
          select: { id: true, name: true },
          orderBy: { name: 'asc' },
          take: LIMIT,
        })
      : [],
  ]);

  // Those who live somewhere come first; most people who moved out are looked for on purpose.
  const people = tenants
    .map(({ id, name, leases }) => {
      const own = leases.find(({ lease }) => !isTakenOver(lease, now));
      return { id, name, unitId: own?.lease.unitId ?? null };
    })
    .filter(({ unitId }) => leasing || unitId)
    .sort((a, b) => Number(!a.unitId) - Number(!b.unitId))
    .slice(0, LIMIT);
  const matches = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  const units = buildings.flatMap(({ id, name, street, units: homes }) =>
    homes.map((unit) => ({
      id: unit.id,
      building: id,
      matches: matches(`${name} ${unit.isImplicit ? '' : unit.number} ${street}`),
    })),
  );
  const whole = buildings.filter(
    ({ name, street, units: homes }) =>
      matches(`${name} ${street}`) && !(homes.length === 1 && homes[0].isImplicit),
  );
  const wholeIds = new Set(whole.map(({ id }) => id));
  // Every home of a building has its name: the building stands for them.
  const homeIds = units
    .filter((unit) => unit.matches && !wholeIds.has(unit.building))
    .map(({ id }) => id)
    .slice(0, LIMIT);
  const fileUnits = documents.flatMap(({ unitId, lease }) => unitId ?? lease?.unitId ?? []);
  const shown = [
    ...new Set([...people.flatMap(({ unitId }) => unitId ?? []), ...homeIds, ...fileUnits]),
  ];
  const homes = new Map(
    shown.length
      ? allHomes(await loadHomes(who, now, { unitIds: shown, client })).map((home) => [
          home.id,
          home,
        ])
      : [],
  );
  const today = todayIn(who.zone, now);
  const [look] = looksOf(who);
  const plate = (home: Home | undefined): Pick<Hit, 'no' | 'mark' | 'icon'> => ({
    no: home?.no ?? '',
    mark: home ? faceOf(home, look, today).mark : 'plain',
    icon: 'home',
  });
  const plain = (icon: Hit['icon']) => ({ no: '', mark: 'plain' as const, icon });

  const found = {
    people: [
      ...people.map((person): Hit => {
        const home = person.unitId ? homes.get(person.unitId) : undefined;
        return {
          key: person.id,
          ...(home ? plate(home) : plain('user')),
          title: person.name,
          sub: home?.name ?? 'Moved out',
          href: home ? openHome(home.id) : `/tenants/${person.id}`,
        };
      }),
      ...applicants.map(({ id, applicantName, unit }): Hit => ({
        key: id,
        ...plain('form'),
        title: applicantName,
        sub: `Applied for ${unit.property.name}${unit.isImplicit ? '' : ` ${unit.number}`}`,
        href: `/applications?applicant=${id}`,
      })),
      ...owners.map(({ id, name }): Hit => ({
        key: id,
        ...plain('user'),
        title: name,
        sub: 'Owner',
        href: '/owners',
      })),
    ].slice(0, LIMIT),
    homes: [
      ...whole.map(({ id, name, units: { length } }): Hit => ({
        key: id,
        ...plain('homes'),
        title: name,
        sub: length === 1 ? '1 home' : `${length} homes`,
        href: `/properties/${id}`,
      })),
      ...homeIds.flatMap((id): Hit[] => {
        const home = homes.get(id);
        if (!home) return [];
        const names = home.people.map(({ name }) => name).join(', ') || 'Vacant';
        return [{ key: id, ...plate(home), title: home.name, sub: names, href: openHome(id) }];
      }),
    ].slice(0, LIMIT),
    files: [
      ...documents.map(({ id, name, unitId, lease }): Hit => {
        const home = homes.get(unitId ?? lease?.unitId ?? '');
        return {
          key: id,
          ...plain('file'),
          title: name,
          sub: home?.name ?? '',
          href: `/api/files/${id}/preview`,
          tab: true,
        };
      }),
      ...templates.map(({ id, name }): Hit => ({
        key: id,
        ...plain('file'),
        title: name,
        sub: 'Lease template',
        href: `/leases/templates/${id}`,
      })),
    ].slice(0, LIMIT),
  };

  const meant = new Set([...people.flatMap(({ unitId }) => unitId ?? []), ...homeIds]);
  const only = meant.size === 1 && !whole.length ? homes.get([...meant][0]) : undefined;
  // Their files are what is usually wanted next.
  if (only && !found.files.length)
    found.files = only.files.map(({ id, name }): Hit => ({
      key: id,
      ...plain('file'),
      title: name,
      sub: only.name,
      href: `/api/files/${id}/preview`,
      tab: true,
    }));
  return {
    ...found,
    one: only ? { id: only.id, name: only.name, lives: Boolean(only.lease) } : null,
  };
}
