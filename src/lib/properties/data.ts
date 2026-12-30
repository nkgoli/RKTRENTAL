import { Prisma, type PrismaClient, type UserRole } from '@prisma/client';
import { db } from '@/lib/db/client';
import { byNumber } from '@/lib/homes/plan';
import { agreementText } from '@/lib/leases/core';
import { currentLease, monthlySince, nextLeases, nextStart } from '@/lib/leases/current';
import { movePhotos } from '@/lib/maintenance/photos';
import { WHOLE } from '@/lib/maintenance/where';
import { unitName } from './format';
import {
  demoValues,
  demoValuesAfterPatch,
  readPropertyRoiInputs,
  roiStorage,
  type PropertyRoiInputs,
} from './roi-inputs';
import {
  IMPLICIT_UNIT_NUMBER,
  NO_NUMBER,
  NUMBER_TAKEN,
  checkTypeChange,
  type FieldErrors,
  type PropertyInput,
  type PropertyTypeValue,
  type UnitInput,
  type UnitStatusValue,
} from './validation';
import { syncSavedAnalysis } from '../analysis/property-sync';

export type PropertyFilter = 'all' | 'multi' | 'single' | 'vacancies' | 'archived';
export const PROPERTY_FILTERS: PropertyFilter[] = [
  'all',
  'multi',
  'single',
  'vacancies',
  'archived',
];

export type WriteResult =
  | { ok: true; id: string; analysis?: { revision: number; status: 'DRAFT' | 'READY' } }
  | { ok: false; errors: FieldErrors };

/** Whoever changes something. */
export type By = { id: string; name: string };

const num = (value: Prisma.Decimal | number | null | undefined) =>
  value == null ? null : Number(value);

const NOT_FOUND = { ok: false, errors: { _form: 'Property not found' } } as const;
const UNIT_NOT_FOUND = { ok: false, errors: { _form: 'Unit not found' } } as const;

type FactsRow = Omit<UnitInput, 'number' | 'bathrooms' | 'listedRent' | 'marketRent' | 'status'> & {
  number: string;
  isImplicit: boolean;
  bathrooms: Prisma.Decimal | null;
  listedRent: Prisma.Decimal | null;
  marketRent: Prisma.Decimal | null;
  status: UnitStatusValue;
};

/** What a home is like, as its form shows it. `isLet`: somebody has a lease for it. */
const factsOf = (unit: FactsRow, isLet: boolean): UnitInput => ({
  number: unit.isImplicit ? null : unit.number,
  bedrooms: unit.bedrooms,
  bathrooms: num(unit.bathrooms),
  squareFeet: unit.squareFeet,
  listedRent: num(unit.listedRent),
  marketRent: num(unit.marketRent),
  floor: unit.floor,
  amenities: unit.amenities,
  hasBalconyPatio: unit.hasBalconyPatio,
  status:
    isLet || unit.status === 'ARCHIVED' ? null : unit.status === 'TURNOVER' ? 'TURNOVER' : 'VACANT',
});

/** What a home could bring in, and who said so when: a comparison of rents names them as well. */
const marketRentBy = (marketRent: number | null, by: By, now: Date) => ({
  marketRent,
  marketRentSetById: marketRent === null ? null : by.id,
  marketRentSetByName: marketRent === null ? null : by.name,
  marketRentSetAt: marketRent === null ? null : now,
});

const aLease = { where: { status: 'ACTIVE' }, select: { id: true }, take: 1 } as const;

export function propertyFilterFrom(value: string | undefined): PropertyFilter {
  return PROPERTY_FILTERS.includes(value as PropertyFilter) ? (value as PropertyFilter) : 'all';
}

const activeLeaseInclude = {
  where: { status: 'ACTIVE' as const },
  omit: agreementText,
  include: { tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' as const } } },
};

/**
 * Org-scoped data access for properties, units and their files. Every query and
 * write carries organizationId, and ids from the URL are always re-checked
 * against it so another organization's rows read as "not found".
 */
export function propertiesDb(organizationId: string, client: PrismaClient = db) {
  if (!organizationId.trim()) throw new Error('organizationId is required');

  /** Who signs leases for a property: its owner, or a manager who owns it themselves. */
  const ownerRoles = { in: ['OWNER', 'MANAGER'] satisfies UserRole[] };

  async function listOwners() {
    const owners = await client.user.findMany({
      where: { organizationId, role: ownerRoles },
      select: { id: true, name: true, email: true },
      orderBy: { name: 'asc' },
    });
    return owners;
  }

  async function ownerError(ownerId: string | null): Promise<FieldErrors | null> {
    if (!ownerId) return null;
    const owner = await client.user.findFirst({
      where: { id: ownerId, organizationId, role: ownerRoles },
      select: { id: true },
    });
    return owner ? null : { ownerId: 'Choose an owner from your organization' };
  }

  async function listProperties(opts: { q?: string; filter?: PropertyFilter } = {}) {
    const filter = opts.filter ?? 'all';
    const q = opts.q?.trim();
    const rows = await client.property.findMany({
      where: {
        organizationId,
        archivedAt: filter === 'archived' ? { not: null } : null,
        ...(filter === 'multi' ? { type: 'MULTI_UNIT' as const } : {}),
        ...(filter === 'single' ? { type: 'SINGLE_UNIT' as const } : {}),
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' as const } },
                { street: { contains: q, mode: 'insensitive' as const } },
                { city: { contains: q, mode: 'insensitive' as const } },
                { postalCode: { contains: q } },
              ],
            }
          : {}),
      },
      include: {
        units: {
          include: {
            leases: {
              where: { status: 'ACTIVE' },
              select: {
                unitId: true,
                monthlyRent: true,
                startDate: true,
                endDate: true,
                term: true,
              },
            },
          },
        },
      },
      orderBy: { name: 'asc' },
    });
    const ids = rows.map((r) => r.id);
    const photos = ids.length
      ? await client.document.findMany({
          where: { organizationId, kind: 'PHOTO', propertyId: { in: ids } },
          orderBy: [
            { isCover: 'desc' },
            { sortOrder: { sort: 'asc', nulls: 'last' } },
            { createdAt: 'asc' },
          ],
          select: { id: true, propertyId: true },
        })
      : [];
    const coverByProperty = new Map<string, string>();
    for (const p of photos)
      if (p.propertyId && !coverByProperty.has(p.propertyId))
        coverByProperty.set(p.propertyId, p.id);

    const summaries = rows
      .map((p) => {
        const units = p.units.filter((u) => u.status !== 'ARCHIVED');
        const occupied = units.filter((u) => u.status === 'OCCUPIED').length;
        const monthlyRent = units.reduce(
          (sum, u) => sum + Number(currentLease(u.leases)?.monthlyRent ?? 0),
          0,
        );
        return {
          id: p.id,
          name: p.name,
          type: p.type as PropertyTypeValue,
          street: p.street,
          city: p.city,
          state: p.state,
          postalCode: p.postalCode,
          archived: p.archivedAt != null,
          unitCount: units.length,
          occupied,
          vacant: units.length - occupied,
          monthlyRent,
          coverPhotoId: coverByProperty.get(p.id) ?? null,
        };
      })
      .filter((p) => (filter === 'vacancies' ? p.vacant > 0 : true));

    const totals = summaries.reduce(
      (t, p) => ({
        units: t.units + p.unitCount,
        occupied: t.occupied + p.occupied,
        vacant: t.vacant + p.vacant,
      }),
      { units: 0, occupied: 0, vacant: 0 },
    );
    return { properties: summaries, totals };
  }

  /** What there is to choose from when something is for a property. */
  const listPropertyNames = () =>
    client.property.findMany({
      where: { organizationId, archivedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });

  async function countByFilter() {
    const [active, multi, single, archived] = await Promise.all([
      client.property.count({ where: { organizationId, archivedAt: null } }),
      client.property.count({ where: { organizationId, archivedAt: null, type: 'MULTI_UNIT' } }),
      client.property.count({ where: { organizationId, archivedAt: null, type: 'SINGLE_UNIT' } }),
      client.property.count({ where: { organizationId, archivedAt: { not: null } } }),
    ]);
    return { all: active, multi, single, archived };
  }

  /** Units that were put away by themselves, not together with their building. */
  const putAway = {
    organizationId,
    status: 'ARCHIVED',
    property: { archivedAt: null },
  } as const satisfies Prisma.UnitWhereInput;

  async function listArchivedUnits() {
    const units = await client.unit.findMany({
      where: putAway,
      select: { id: true, number: true, property: { select: { id: true, name: true } } },
    });
    return units.sort(
      (a, b) =>
        byNumber.compare(a.property.name, b.property.name) || byNumber.compare(a.number, b.number),
    );
  }

  /** How many buildings and units there are to bring back. */
  async function countArchived(): Promise<number> {
    const [properties, units] = await Promise.all([
      client.property.count({ where: { organizationId, archivedAt: { not: null } } }),
      client.unit.count({ where: putAway }),
    ]);
    return properties + units;
  }

  async function getProperty(id: string) {
    const property = await client.property.findFirst({
      where: { id, organizationId },
      include: {
        owner: { select: { id: true, name: true } },
        units: {
          orderBy: { number: 'asc' },
          include: { leases: activeLeaseInclude },
        },
        roiProvenance: { select: { label: true, values: true } },
      },
    });
    if (!property) return null;

    const [documents, repairs] = await Promise.all([
      client.document.findMany({
        where: { organizationId, propertyId: id },
        orderBy: [
          { isCover: 'desc' },
          { sortOrder: { sort: 'asc', nulls: 'last' } },
          { createdAt: 'desc' },
        ],
      }),
      client.maintenanceRequest.count({
        where: { organizationId, propertyId: id, status: { notIn: ['DONE', 'CANCELLED'] } },
      }),
    ]);

    const live = property.units.filter((u) => u.status !== 'ARCHIVED');
    const occupied = live.filter((u) => u.status === 'OCCUPIED').length;
    const now = new Date();
    const next = nextLeases(property.units.flatMap((u) => u.leases));
    const monthlyFrom = (lease: Parameters<typeof monthlySince>[0] & { id: string }) =>
      monthlySince(lease, now, next.get(lease.id)?.startDate);
    const units = property.units.map((u) => {
      const lease = currentLease(u.leases, now);
      const tenant = lease?.tenants[0]?.tenant ?? null;
      const monthly = lease && monthlyFrom(lease);
      return {
        id: u.id,
        number: u.number,
        isImplicit: u.isImplicit,
        bedrooms: u.bedrooms,
        bathrooms: num(u.bathrooms),
        squareFeet: u.squareFeet,
        listedRent: num(u.listedRent),
        status: u.status as UnitStatusValue,
        facts: factsOf(u, u.leases.length > 0),
        leaseId: lease?.id ?? null,
        rent: lease ? Number(lease.monthlyRent) : null,
        /** Term of the active lease shown on the overview's units table (read-only). */
        leaseStart: lease?.startDate ?? null,
        leaseEnd: lease && !monthly ? lease.endDate : null,
        /** Since when it goes from month to month. It has no end then. */
        monthly,
        /** Another lease already starts when this one ends. */
        followed: lease ? next.has(lease.id) : false,
        tenant: tenant ? { id: tenant.id, name: tenant.name } : null,
      };
    });
    const in90 = now.getTime() + 90 * 24 * 3600 * 1000;
    const expiring = property.units.flatMap((u) =>
      u.leases.filter(
        (lease) => !next.has(lease.id) && !monthlyFrom(lease) && lease.endDate.getTime() <= in90,
      ),
    ).length;
    const monthlyRent = units.reduce(
      (s, u) => s + (u.status === 'ARCHIVED' ? 0 : (u.rent ?? 0)),
      0,
    );

    return {
      id: property.id,
      name: property.name,
      type: property.type as PropertyTypeValue,
      street: property.street,
      city: property.city,
      state: property.state,
      postalCode: property.postalCode,
      yearBuilt: property.yearBuilt,
      hasSharedLaundry: property.hasSharedLaundry,
      isFloodZone: property.isFloodZone,
      roiInputs: readPropertyRoiInputs(property),
      archived: property.archivedAt != null,
      owner: property.owner,
      units,
      stats: {
        unitCount: live.length,
        occupied,
        occupancy: live.length ? Math.round((occupied / live.length) * 100) : 0,
        monthlyRent,
        openRepairs: repairs,
        expiringLeases: expiring,
      },
      photos: documents.filter((d) => d.kind === 'PHOTO').map(fileView),
      files: documents.filter((d) => d.kind !== 'PHOTO').map(fileView),
    };
  }

  async function getUnit(propertyId: string, unitId: string) {
    const unit = await client.unit.findFirst({
      where: { id: unitId, propertyId, organizationId },
      include: {
        property: { select: { id: true, name: true, type: true, archivedAt: true } },
        leases: {
          orderBy: { startDate: 'desc' },
          omit: agreementText,
          include: { tenants: { include: { tenant: true }, orderBy: { isPrimary: 'desc' } } },
        },
        maintenanceRequests: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!unit) return null;

    const documents = await client.document.findMany({
      where: { organizationId, unitId },
      orderBy: [
        { isCover: 'desc' },
        { sortOrder: { sort: 'asc', nulls: 'last' } },
        { createdAt: 'desc' },
      ],
    });
    const now = new Date();
    const current = currentLease(
      unit.leases.filter((l) => l.status === 'ACTIVE'),
      now,
    );
    const primary = (l: (typeof unit.leases)[number]) => l.tenants[0]?.tenant ?? null;

    return {
      id: unit.id,
      number: unit.number,
      isImplicit: unit.isImplicit,
      bedrooms: unit.bedrooms,
      bathrooms: num(unit.bathrooms),
      squareFeet: unit.squareFeet,
      listedRent: num(unit.listedRent),
      marketRent: num(unit.marketRent),
      floor: unit.floor,
      amenities: unit.amenities,
      status: unit.status as UnitStatusValue,
      facts: factsOf(
        unit,
        unit.leases.some(({ status }) => status === 'ACTIVE'),
      ),
      property: {
        id: unit.property.id,
        name: unit.property.name,
        type: unit.property.type as PropertyTypeValue,
        archived: unit.property.archivedAt != null,
      },
      currentLease: current
        ? {
            id: current.id,
            startDate: current.startDate,
            endDate: current.endDate,
            /** Since when it goes from month to month. The end date then says nothing. */
            monthly: monthlySince(current, now, nextStart({ ...current, unit })),
            monthlyRent: Number(current.monthlyRent),
            deposit: Number(current.deposit),
            status: current.status,
            /** Another lease already starts when this one ends. */
            followed: nextLeases(unit.leases).has(current.id),
            tenant: primary(current)
              ? {
                  id: primary(current)!.id,
                  name: primary(current)!.name,
                  email: primary(current)!.email,
                  phone: primary(current)!.phone,
                }
              : null,
          }
        : null,
      leaseHistory: unit.leases.map((l) => ({
        id: l.id,
        tenantName: primary(l)?.name ?? 'No tenant',
        startDate: l.startDate,
        endDate: l.endDate,
        monthlyRent: Number(l.monthlyRent),
        status: l.status,
      })),
      maintenance: unit.maintenanceRequests.map((m) => ({
        id: m.id,
        title: m.title,
        status: m.status,
        priority: m.priority,
        createdAt: m.createdAt,
      })),
      openRepairs: unit.maintenanceRequests.filter(
        (m) => m.status !== 'DONE' && m.status !== 'CANCELLED',
      ).length,
      photos: documents.filter((d) => d.kind === 'PHOTO').map(fileView),
      files: documents.filter((d) => d.kind !== 'PHOTO').map(fileView),
    };
  }

  /** What a home is like, or null if there is none of that id. */
  async function getFacts(unitId: string): Promise<UnitInput | null> {
    const unit = await client.unit.findFirst({
      where: { id: unitId, organizationId },
      include: { leases: aLease },
    });
    return unit && factsOf(unit, unit.leases.length > 0);
  }

  async function createProperty(input: PropertyInput): Promise<WriteResult> {
    const ownerErr = await ownerError(input.ownerId);
    if (ownerErr) return { ok: false, errors: ownerErr };

    const { unitCount, roiInputs, ...fields } = input;
    const created = await client.$transaction(async (tx) => {
      const property = await tx.property.create({
        data: { ...fields, ...roiStorage(null, roiInputs), organizationId },
        select: { id: true },
      });
      if (input.type === 'SINGLE_UNIT') {
        await tx.unit.create({
          data: {
            organizationId,
            propertyId: property.id,
            number: IMPLICIT_UNIT_NUMBER,
            isImplicit: true,
            status: 'VACANT',
          },
        });
      } else if (unitCount > 0) {
        await tx.unit.createMany({
          data: Array.from({ length: unitCount }, (_, i) => ({
            organizationId,
            propertyId: property.id,
            number: String(i + 1),
            status: 'VACANT' as const,
          })),
        });
      }
      return property;
    });
    return { ok: true, id: created.id };
  }

  async function updateProperty(
    id: string,
    input: PropertyInput,
    changedBasics?: string[],
    /** An explicit Edit Property save also updates this property's saved ROI analysis. */
    { syncAnalysis = false }: { syncAnalysis?: boolean } = {},
  ): Promise<WriteResult> {
    const ownerErr =
      !changedBasics || changedBasics.includes('ownerId') ? await ownerError(input.ownerId) : null;
    if (ownerErr) return { ok: false, errors: ownerErr };

    const { unitCount: _unitCount, roiInputs, ...fields } = input;
    void _unitCount;
    return client.$transaction(async (tx) => {
      // Serialize financial patches on this tenant-owned row to avoid lost sibling fields.
      await tx.$queryRaw`SELECT id FROM "Property" WHERE id = ${id} AND "organizationId" = ${organizationId} FOR UPDATE`;
      const current = await tx.property.findFirst({
        where: { id, organizationId },
        include: { units: { select: { id: true, number: true, status: true } } },
      });
      if (!current) return NOT_FOUND;
      const basics = changedBasics
        ? Object.fromEntries(Object.entries(fields).filter(([key]) => changedBasics.includes(key)))
        : fields;
      const nextType = basics.type ?? current.type;
      const liveUnits = current.units.filter((u) => u.status !== 'ARCHIVED').length;
      const typeErr =
        current.type === nextType
          ? null
          : checkTypeChange(nextType as PropertyTypeValue, liveUnits);
      if (typeErr) return { ok: false, errors: typeErr };
      await tx.property.updateMany({
        where: { id, organizationId },
        data: { ...basics, ...roiStorage(current.roiInputs, roiInputs) },
      });
      if (roiInputs) await releaseDemoValues(tx, id, roiInputs);
      const analysis =
        syncAnalysis && roiInputs
          ? await syncSavedAnalysis(tx, organizationId, id, roiInputs)
          : null;
      if (current.type !== nextType) {
        if (nextType === 'MULTI_UNIT') {
          await tx.unit.updateMany({
            where: { propertyId: id, organizationId },
            data: { isImplicit: false },
          });
        } else {
          // Its one unit is the house now. Without any, the house it was before it had units is back.
          const house = current.units.find((u) => u.number === IMPLICIT_UNIT_NUMBER);
          const only = current.units.find((u) => u.status !== 'ARCHIVED') ?? house;
          const number = !house || house === only ? IMPLICIT_UNIT_NUMBER : only!.number;
          if (only)
            await tx.unit.updateMany({
              where: { id: only.id, organizationId },
              data: {
                isImplicit: true,
                number,
                ...(only.status === 'ARCHIVED' && { status: 'VACANT' }),
              },
            });
          const { id: unitId } =
            only ??
            (await tx.unit.create({
              data: { organizationId, propertyId: id, number, isImplicit: true },
              select: { id: true },
            }));
          await allToHouse(tx, { propertyId: id, unitId });
        }
      }
      return { ok: true, id, ...(analysis ? { analysis } : {}) };
    });
  }

  /** A house is no more than its one home: what was about all of the building is about that one now. */
  async function allToHouse(
    tx: Prisma.TransactionClient,
    { propertyId, unitId }: { propertyId: string; unitId: string },
  ) {
    const own = { organizationId, propertyId, unitId: null };
    const repairs = await tx.maintenanceRequest.findMany({ where: own, select: { id: true } });
    const ids = repairs.map(({ id }) => id);
    await movePhotos(tx, organizationId, ids, { propertyId, unitId });
    await tx.maintenanceRequest.updateMany({ where: own, data: { unitId } });
    await tx.note.updateMany({ where: own, data: { unitId } });
  }

  /** Says who owns a property, and changes nothing else about it. */
  async function setOwner(id: string, ownerId: string): Promise<WriteResult> {
    const errors = await ownerError(ownerId);
    if (errors) return { ok: false, errors };
    const { count } = await client.property.updateMany({
      where: { id, organizationId },
      data: { ownerId },
    });
    return count ? { ok: true, id } : NOT_FOUND;
  }

  async function updateRoiInputs(id: string, patch: PropertyRoiInputs): Promise<WriteResult> {
    return client.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Property" WHERE id = ${id} AND "organizationId" = ${organizationId} FOR UPDATE`;
      const current = await tx.property.findFirst({ where: { id, organizationId } });
      if (!current) return NOT_FOUND;
      await tx.property.updateMany({
        where: { id, organizationId },
        data: roiStorage(current.roiInputs, patch),
      });
      await releaseDemoValues(tx, id, patch);
      return { ok: true, id };
    });
  }

  /** Values a customer supplies or clears are theirs, even if equal to a demo value. */
  async function releaseDemoValues(
    tx: Prisma.TransactionClient,
    id: string,
    patch: PropertyRoiInputs,
  ) {
    const provenance = await tx.propertyRoiProvenance.findFirst({
      where: { propertyId: id, organizationId },
    });
    if (!provenance) return;
    const values = demoValuesAfterPatch(provenance, patch);
    if (Object.keys(values).length === Object.keys(demoValues(provenance)).length) return;
    await tx.propertyRoiProvenance.updateMany({
      where: { propertyId: id, organizationId },
      data: { values: values as Prisma.InputJsonObject },
    });
  }

  /** Takes a property off every list, or puts it back. Its page for strangers doesn't come back. */
  async function setPropertyArchived(id: string, archived: boolean): Promise<WriteResult> {
    return client.$transaction(async (tx) => {
      // A lease that is about to begin waits for this, or this for the lease.
      await tx.$queryRaw`SELECT "id" FROM "Unit" WHERE "propertyId" = ${id} AND "organizationId" = ${organizationId} ORDER BY "id" FOR UPDATE`;
      const existing = await tx.property.findFirst({
        where: { id, organizationId },
        select: { id: true },
      });
      if (!existing) return NOT_FOUND;
      const its = { organizationId, unit: { propertyId: id } };
      if (archived) {
        const active = await tx.lease.count({ where: { ...its, status: 'ACTIVE' } });
        if (active > 0) {
          return {
            ok: false,
            errors: {
              _form: `${active} active ${active === 1 ? 'lease' : 'leases'} must end before this property can be archived`,
            },
          };
        }
        await tx.listing.updateMany({ where: its, data: { openSince: null } });
      }
      await tx.property.updateMany({
        where: { id, organizationId },
        data: { archivedAt: archived ? new Date() : null },
      });
      return { ok: true, id };
    });
  }

  /** The same for one unit. A house has only one, so that is archived with its property. */
  async function setUnitArchived(unitId: string, archived: boolean): Promise<WriteResult> {
    return client.$transaction(async (tx) => {
      const unit = await lockedUnit(tx, unitId);
      if (!unit || (archived && unit.isImplicit)) return UNIT_NOT_FOUND;
      const isLet = unit.leases.length > 0;
      if (archived && isLet)
        return {
          ok: false,
          errors: { _form: 'End the active lease before archiving this unit' },
        };
      if (archived)
        await tx.listing.updateMany({
          where: { organizationId, unitId },
          data: { openSince: null },
        });
      if (archived !== (unit.status === 'ARCHIVED'))
        await tx.unit.updateMany({
          where: { id: unitId, organizationId },
          data: { status: archived ? 'ARCHIVED' : isLet ? 'OCCUPIED' : 'VACANT' },
        });
      return { ok: true, id: unitId };
    });
  }

  /** A unit that nobody else can change until this is through, nor begin a lease for. */
  async function lockedUnit(tx: Prisma.TransactionClient, unitId: string) {
    await tx.$queryRaw`SELECT "id" FROM "Unit" WHERE "id" = ${unitId} AND "organizationId" = ${organizationId} FOR UPDATE`;
    return tx.unit.findFirst({
      where: { id: unitId, organizationId },
      include: { leases: aLease },
    });
  }

  async function createUnit(
    propertyId: string,
    input: UnitInput,
    by: By,
    now = new Date(),
  ): Promise<WriteResult> {
    const { number, marketRent, status, ...facts } = input;
    if (number === null) return { ok: false, errors: { number: NO_NUMBER } };
    const property = await client.property.findFirst({
      where: { id: propertyId, organizationId },
      include: { units: { select: { status: true } } },
    });
    if (!property) return NOT_FOUND;
    if (property.archivedAt)
      return { ok: false, errors: { _form: 'Restore this property before adding units' } };
    if (property.type === 'SINGLE_UNIT' && property.units.some((u) => u.status !== 'ARCHIVED')) {
      return { ok: false, errors: { _form: 'A single-unit property already has its one unit' } };
    }
    try {
      const unit = await client.unit.create({
        data: {
          ...facts,
          ...marketRentBy(marketRent, by, now),
          number,
          status: status ?? 'VACANT',
          organizationId,
          propertyId,
          isImplicit: property.type === 'SINGLE_UNIT',
        },
        select: { id: true },
      });
      return { ok: true, id: unit.id };
    } catch (e) {
      if (isUniqueViolation(e)) return { ok: false, errors: { number: NUMBER_TAKEN } };
      throw e;
    }
  }

  /**
   * Changes what a home is like. Whether it is occupied follows its lease, and an archived one stays
   * archived. What it was compared to is said again only when its market rent is another one.
   */
  async function updateUnit(
    unitId: string,
    { number, marketRent, status, ...facts }: UnitInput,
    by: By,
    now = new Date(),
  ): Promise<WriteResult> {
    try {
      return await client.$transaction(async (tx) => {
        const unit = await lockedUnit(tx, unitId);
        if (!unit) return UNIT_NOT_FOUND;
        const isLet = unit.leases.length > 0;
        const said = unit.status === 'ARCHIVED' ? null : isLet ? 'OCCUPIED' : status;
        await tx.unit.updateMany({
          where: { id: unitId, organizationId },
          data: {
            ...facts,
            ...(number !== null && !unit.isImplicit && { number }),
            ...(marketRent !== num(unit.marketRent) && marketRentBy(marketRent, by, now)),
            ...(said && { status: said }),
          },
        });
        return { ok: true, id: unitId };
      });
    } catch (e) {
      if (isUniqueViolation(e)) return { ok: false, errors: { number: NUMBER_TAKEN } };
      throw e;
    }
  }

  /**
   * Read-only context for the property overview's Next steps: the open repairs to name first and
   * each unit's open applications. Org-scoped like every other read.
   */
  async function getOverviewSignals(propertyId: string, unitId?: string) {
    const [repairs, applications] = await Promise.all([
      client.maintenanceRequest.findMany({
        where: {
          organizationId,
          propertyId,
          ...(unitId ? { unitId } : {}),
          status: { notIn: ['DONE', 'CANCELLED'] },
        },
        select: {
          title: true,
          priority: true,
          unit: { select: { number: true, isImplicit: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
      client.application.findMany({
        where: {
          organizationId,
          unit: { propertyId, organizationId },
          ...(unitId ? { unitId } : {}),
          status: { in: ['SUBMITTED', 'SCREENING', 'REVIEW'] },
        },
        select: { unitId: true, applicantName: true, appliedAt: true, status: true },
        orderBy: { appliedAt: 'asc' },
      }),
    ]);
    const rank = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 } as const;
    const first = [...repairs].sort((a, b) => rank[a.priority] - rank[b.priority])[0] ?? null;
    const applicants: Record<
      string,
      { count: number; first: { name: string; appliedAt: Date; status: string } }
    > = {};
    for (const app of applications) {
      const entry = applicants[app.unitId];
      if (entry) entry.count += 1;
      else
        applicants[app.unitId] = {
          count: 1,
          first: { name: app.applicantName, appliedAt: app.appliedAt, status: app.status },
        };
    }
    return {
      repairs: {
        open: repairs.length,
        urgent: repairs.filter((r) => r.priority === 'URGENT').length,
        first: first
          ? {
              title: first.title,
              place: !first.unit
                ? WHOLE
                : first.unit.isImplicit
                  ? null
                  : unitName(first.unit.number),
              priority: first.priority as string,
            }
          : null,
      },
      applicants,
    };
  }

  return {
    listOwners,
    listProperties,
    listPropertyNames,
    countByFilter,
    listArchivedUnits,
    countArchived,
    getProperty,
    getUnit,
    getFacts,
    getOverviewSignals,
    createProperty,
    updateProperty,
    setOwner,
    updateRoiInputs,
    setPropertyArchived,
    setUnitArchived,
    createUnit,
    updateUnit,
  };
}

function isUniqueViolation(e: unknown): boolean {
  return e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';
}

function fileView(d: {
  id: string;
  name: string;
  kind: string;
  mimeType: string;
  sizeBytes: bigint;
  createdAt: Date;
  isCover?: boolean;
  caption?: string | null;
}) {
  return {
    id: d.id,
    name: d.name,
    kind: d.kind,
    mimeType: d.mimeType,
    sizeBytes: Number(d.sizeBytes),
    createdAt: d.createdAt,
    isCover: d.isCover ?? false,
    caption: d.caption ?? null,
  };
}

export type PropertyDetail = NonNullable<
  Awaited<ReturnType<ReturnType<typeof propertiesDb>['getProperty']>>
>;
export type UnitDetail = NonNullable<
  Awaited<ReturnType<ReturnType<typeof propertiesDb>['getUnit']>>
>;
export type OverviewSignals = Awaited<
  ReturnType<ReturnType<typeof propertiesDb>['getOverviewSignals']>
>;
export type PropertySummary = Awaited<
  ReturnType<ReturnType<typeof propertiesDb>['listProperties']>
>['properties'][number];
