import type { Prisma, PrismaClient } from '@prisma/client';
import { oneLine, type Company } from '@/lib/company/core';
import { loadCompany } from '@/lib/company/load';
import { db } from '@/lib/db/client';
import { dateInput, parseLeaseDate } from '@/lib/leases/core';
import type { Offer } from '@/lib/homes/types';
import type { LeaseTermName } from '@/lib/leases/current';
import { freeAfter, startAfter } from '@/lib/leases/next';
import {
  baseRentOn,
  baseTerms,
  dueDayOn,
  readExtras,
  rentStartsOn,
  rentToChange,
} from '@/lib/ledger/core';
import { goingOn } from '@/lib/ledger/extras';
import { leaseTerms, toLedgerCharge, toLedgerPayment } from '@/lib/ledger/store';
import { offersOn } from '@/lib/leasing/offers';
import { todayIn } from '@/lib/reader-day';
import { coerceDraft, fieldsFromTerms, homeFields, settle, snapshotTerms } from './draft-model';
import { startingFees } from './fees';
import { namesInOrder, onlyOccupants } from './format';
import { leaseRecords, recordFields, storedDraft } from './lease-terms';
import { defaultTemplate, getTemplate, listTemplates } from './template-service';
import { emptyDraft, type WizardDraft } from './types';
import { withPets } from './value-sources';
import { endOptionDates, optionsFor } from './validation';

/** What a new lease starts with, so there is as little as possible left to type. */

type Client = PrismaClient | Prisma.TransactionClient;
type Money = { toString(): string };
const withHome = {
  property: { include: { owner: { select: { name: true, email: true, role: true } } } },
} satisfies Prisma.UnitInclude;
type UnitWithHome = Prisma.UnitGetPayload<{ include: typeof withHome }>;

/** What the home itself says about the lease. */
const features = (unit: UnitWithHome) => ({
  ...homeFields(unit),
  balconyPatio: unit.hasBalconyPatio,
  sharedLaundry: unit.property.hasSharedLaundry,
  floodZone: unit.property.isFloodZone,
});

type Landlord = Partial<
  Pick<WizardDraft, 'lessorName' | 'lessorAddress' | 'lessorPhone' | 'lessorEmail'>
>;
/** Where the company is the landlord, it is reached as it says today: it can have moved. */
const reached = (landlord: Landlord, { name, address, phone }: Company): Landlord =>
  landlord.lessorName !== name
    ? landlord
    : {
        ...landlord,
        ...(address && { lessorAddress: oneLine(address) }),
        ...(phone && { lessorPhone: phone }),
      };

/** The landlord and the utilities usually stay the same from one lease to the next. */
async function habits(
  client: Client,
  organizationId: string,
  unit: UnitWithHome,
): Promise<Partial<WizardDraft>> {
  const company = await loadCompany(organizationId, client);
  // The last one written for this home, or else for this building. One that has moved here since can
  // still speak of the home it was signed for (`leases/home.ts`).
  const [last] = await client.$queryRaw<{ draft: Prisma.JsonObject }[]>`
    SELECT d."data"->'draft' AS draft FROM "Lease" l
    JOIN "Unit" h ON h."id" = l."unitId"
    JOIN "LeaseDraft" d ON d."leaseId" = l."id"
    JOIN "Unit" u ON u."id" = COALESCE(NULLIF(d."data"->'draft'->>'unitId', ''), l."unitId")
    WHERE l."organizationId" = ${organizationId} AND h."propertyId" = ${unit.propertyId}
      AND u."propertyId" = h."propertyId" AND d."data"->'draft'->>'flow' = '2'
    ORDER BY (u."id" = ${unit.id}) DESC, d."updatedAt" DESC
    LIMIT 1`;
  if (last) {
    const before = coerceDraft(last.draft);
    if (before.lessorName && before.lessorAddress)
      return {
        ...reached(landlordOf(before), company),
        tenantUtilities: before.tenantUtilities,
        landlordUtilities: before.landlordUtilities,
        appliances: before.appliances,
      };
  }
  // The property's owner signs for the landlord, so the lease names them.
  const { owner } = unit.property;
  if (owner) {
    // Whoever runs the company is found where it is.
    const name = owner.role === 'MANAGER' ? owner.name : company.name;
    return reached({ lessorName: owner.name, lessorEmail: owner.email }, { ...company, name });
  }
  return reached({ lessorName: company.name, lessorEmail: company.email ?? '' }, company);
}
const landlordOf = ({ lessorName, lessorAddress, lessorPhone, lessorEmail }: WizardDraft) => ({
  ...{ lessorName, lessorAddress, lessorPhone, lessorEmail },
});

/**
 * What a lease says about its home where that is another one than it was written for. The landlord only
 * changes with the owner. What nobody knows about them is empty then, not what it was for the other one.
 */
export async function forHome(
  client: Client,
  organizationId: string,
  unitId: string,
  ownerBefore: string | null | undefined,
): Promise<Partial<WizardDraft>> {
  const unit = await client.unit.findFirstOrThrow({
    where: { id: unitId, organizationId },
    include: withHome,
  });
  if (unit.property.ownerId === ownerBefore) return features(unit);
  const {
    lessorName = '',
    lessorAddress = '',
    lessorPhone = '',
    lessorEmail = '',
  } = await habits(client, organizationId, unit);
  return { ...features(unit), lessorName, lessorAddress, lessorPhone, lessorEmail };
}

async function usualTemplate(client: PrismaClient, organizationId: string, unit: UnitWithHome) {
  const { templates, properties, standardId } = await listTemplates(organizationId, client);
  const property = properties.find((entry) => entry.id === unit.propertyId);
  return defaultTemplate(templates, property, standardId) ?? null;
}

/** A new lease for a home: its template, usual fees, landlord and features already filled in. */
export async function newLeaseDraft(
  organizationId: string,
  {
    unitId,
    tenants = [],
    from,
    templateId,
    zone,
  }: {
    unitId: string;
    /** Those it is for. The first one is the main contact. */
    tenants?: { id: string; name: string }[];
    /** The day they want to move in; it starts no earlier than the home is free. */
    from?: string;
    /** The wording it was asked for with, in place of the property's own. */
    templateId?: string;
    /** Where it is written: a home that is free is let from the day it is there. */
    zone?: string;
  },
  client: PrismaClient = db,
): Promise<WizardDraft> {
  const unit = await client.unit.findFirstOrThrow({
    where: { id: unitId, organizationId },
    include: withHome,
  });
  const template =
    (templateId && (await getTemplate(organizationId, templateId, client))) ||
    (await usualTemplate(client, organizationId, unit));
  const rent = unit.listedRent?.toString() ?? '';
  const now = new Date();
  const today = new Date(todayIn(zone, now));
  // The last lease there is on this home, if somebody still lives there then.
  const last = await client.lease.findFirst({
    where: {
      unitId,
      organizationId,
      status: 'ACTIVE',
      OR: [{ endDate: { gte: today } }, { term: { not: 'FIXED' } }],
    },
    orderBy: { startDate: 'desc' },
    select: { endDate: true, term: true, rentDueDay: true, rentSteps: true, moveOutDate: true },
  });
  const free = last ? freeAfter(last, now) : today;
  const wanted = parseLeaseDate(from ?? '');
  const tenantIds = tenants.map(({ id }) => id);
  const primaryTenantId = tenantIds[0] ?? '';
  const draft = emptyDraft({
    ...features(unit),
    ...(await habits(client, organizationId, unit)),
    startDate: dateInput(wanted && wanted > free ? wanted : free),
    options: ['auto-renew'],
    monthlyRent: rent,
    deposit: rent,
    tenantIds,
    primaryTenantId,
    tenantNames: namesInOrder(tenants, tenantIds, primaryTenantId),
    ...(template ? { template, ...startingFees(template, unit.property.state, rent) } : {}),
  });
  return settle(template?.defaultFees.petsAllowed ? { ...draft, ...withPets(draft, true) } : draft);
}

export type RenewalSource = {
  unitId: string;
  endDate: Date;
  term: LeaseTermName;
  monthlyRent: Money;
  deposit: Money;
  petDeposit?: Money;
  lateFee: Money;
  graceDays: number;
  rentDueDay?: number;
  rentSteps?: unknown;
  rentExtras?: unknown;
  prorateFirstMonth?: boolean;
  prorateLastMonth?: boolean;
  occupants?: string | null;
  tenants: { tenantId: string; isPrimary: boolean }[];
  draft?: { data: unknown } | null;
  termsSnapshot: unknown;
};

/** What the tenants agreed to, in place of the same rent for another year. */
function agreedTerms(
  offer: Pick<Offer, 'rentCents' | 'until'>,
  start: string,
): Partial<WizardDraft> {
  const year = endOptionDates(start).fullYear === offer.until;
  return {
    monthlyRent: (offer.rentCents / 100).toFixed(2),
    ...(!year && { endOption: 'custom', customEndDate: offer.until }),
  };
}

/** The next year of a lease: the same terms and wording, and the deposits already held. */
export function renewalDefaults(
  source: RenewalSource,
  now = new Date(),
  agreed?: Pick<Offer, 'rentCents' | 'until'> | null,
): WizardDraft {
  const stored = storedDraft(source);
  const before = coerceDraft(stored ?? { flow: 2, ...fieldsFromTerms(source.termsSnapshot) });
  const terms = source.termsSnapshot as
    | {
        template?: unknown;
        overrides?: unknown;
      }
    | null
    | undefined;
  const charged = (value: Money | undefined) => Number(value?.toString() ?? 0) > 0;
  const petDeposit = source.petDeposit?.toString() ?? '';
  // Where only its wording is left, that says better whether it goes on.
  const options =
    stored || !source.termsSnapshot ? optionsFor(before.options, source.term) : before.options;
  const start = startAfter({ ...source, rentSteps: source.rentSteps }, now);
  // What the lease asks for by then.
  const rent = baseTerms(source);
  const rentDueDay = dueDayOn(rent, start);
  return settle({
    ...before,
    // The wording that was agreed to, not the template as it reads today.
    ...(terms?.template
      ? {
          template: coerceDraft({ flow: 2, template: terms.template }).template,
          termOverrides: coerceDraft({ flow: 2, termOverrides: terms.overrides }).termOverrides,
        }
      : {}),
    renewalTerms: snapshotTerms(source.termsSnapshot),
    unitId: source.unitId,
    tenantIds: source.tenants.map((entry) => entry.tenantId),
    primaryTenantId:
      source.tenants.find((entry) => entry.isPrimary)?.tenantId ??
      source.tenants[0]?.tenantId ??
      '',
    occupants: source.occupants ?? before.occupants,
    startDate: dateInput(start),
    endOption: 'full-year',
    customEndDate: '',
    monthlyRent: String(baseRentOn(rent, start) / 100),
    deposit: source.deposit.toString(),
    heldDeposit: source.deposit.toString(),
    lateFee: source.lateFee.toString(),
    lateFeeEnabled: charged(source.lateFee),
    graceDays: source.graceDays,
    rentDueDay,
    extras: goingOn(
      { startDate: start, rentDueDay, steps: null, extras: [] },
      readExtras(source.rentExtras),
    ),
    prorateFirstMonth: source.prorateFirstMonth ?? true,
    prorateLastMonth: source.prorateLastMonth ?? true,
    moveInFeeEnabled: false,
    petDepositEnabled: charged(source.petDeposit),
    petDeposit,
    heldPetDeposit: petDeposit,
    options:
      charged(source.petDeposit) && !options.includes('pets-allowed')
        ? [...options, 'pets-allowed']
        : options,
    ...(agreed && agreedTerms(agreed, dateInput(start))),
  });
}

type PaidSource = Prisma.LeaseGetPayload<{ include: { charges: true; payments: true } }>;

/** Whether a renewal's days before its first due date are paid with the current lease's rent already. */
function firstDaysPaid(source: PaidSource, startDate: Date): boolean {
  const charges = source.charges.map(toLedgerCharge);
  const payments = source.payments.map(toLedgerPayment);
  const rentDueDay = dueDayOn(baseTerms(source), startDate);
  const paidTwice = (prorateFirstMonth: boolean) => {
    const nextRent = rentStartsOn({ startDate, rentDueDay, steps: null, prorateFirstMonth });
    const schedule = { ...leaseTerms(source), nextStart: startDate, nextRent };
    return rentToChange(schedule, charges, payments, startDate).paid.length > 0;
  };
  return paidTwice(true) && !paidTwice(false);
}

/**
 * A lease can have moved to another home while what was signed stayed as it was (`leases/home.ts`). Then
 * its wording is about the old one, and this is what a new one says. Null where nothing is to be said.
 */
async function movedHome(
  client: Client,
  organizationId: string,
  source: Pick<RenewalSource, 'unitId' | 'draft' | 'termsSnapshot'>,
): Promise<Partial<WizardDraft> | null> {
  const { unitId } = coerceDraft(storedDraft(source));
  if (!unitId || unitId === source.unitId) return null;
  const before = await client.unit.findFirst({
    where: { id: unitId, organizationId },
    select: { property: { select: { ownerId: true } } },
  });
  return forHome(client, organizationId, source.unitId, before?.property.ownerId);
}

/** A renewal of an active lease, with today's records for the home and the tenants. */
export async function renewalDraft(
  organizationId: string,
  leaseId: string,
  client: PrismaClient = db,
): Promise<WizardDraft | null> {
  const source = await client.lease.findFirst({
    where: { id: leaseId, organizationId, status: 'ACTIVE' },
    include: { ...leaseRecords, charges: true, payments: true, unit: { include: withHome } },
  });
  if (!source) return null;
  const offer = (await offersOn(organizationId, [leaseId], client)).get(leaseId);
  const draft = {
    ...renewalDefaults(source, new Date(), offer?.answer === 'agreed' ? offer : null),
    ...(await movedHome(client, organizationId, source)),
  };
  const start = parseLeaseDate(draft.startDate);
  const home = features(source.unit);
  const records = recordFields(draft, source);
  return {
    ...draft,
    prorateFirstMonth: draft.prorateFirstMonth && !(start && firstDaysPaid(source, start)),
    occupants: onlyOccupants(draft.occupants, records.tenantNames),
    ...(draft.lessorName && draft.lessorAddress
      ? reached(landlordOf(draft), await loadCompany(organizationId, client))
      : await habits(client, organizationId, source.unit)),
    ...records,
    balconyPatio: draft.balconyPatio || home.balconyPatio,
    sharedLaundry: draft.sharedLaundry || home.sharedLaundry,
    floodZone: draft.floodZone || home.floodZone,
    template: draft.template ?? (await usualTemplate(client, organizationId, source.unit)),
  };
}
