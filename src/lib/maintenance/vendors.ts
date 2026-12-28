import type { Prisma, PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { literal } from '@/lib/db/literal';
import { parsePerson, type FieldErrors, type FormLike } from '@/lib/tenants/validation';
import { MaintenanceError } from './error';

/** Who does repairs for a landlord, and how to reach them. */

export const MAX_VENDOR = 80;
const TOO_LONG = `Use up to ${MAX_VENDOR} characters.`;

export type VendorInput = {
  name: string;
  /** What they do: "Plumbing". */
  trade: string | null;
  phone: string | null;
  email: string | null;
};
export type VendorProblems = Partial<Record<keyof VendorInput | 'into', string>>;
type Saved = { saved: true } | { problems: VendorProblems; message?: string };

/** A name as it is kept, without a space too many. */
export const tidy = (name: string): string => name.trim().replace(/\s+/g, ' ');

export function parseVendor(
  form: FormLike,
): { ok: true; data: VendorInput } | { ok: false; problems: VendorProblems } {
  const problems: Pick<FieldErrors, 'name' | 'phone' | 'email'> & VendorProblems = {};
  const { name, phone, email } = parsePerson(form, problems, 'Enter a name.');
  const trade = tidy(String(form.get('trade') ?? ''));
  if (tidy(name).length > MAX_VENDOR) problems.name = TOO_LONG;
  if (trade.length > MAX_VENDOR) problems.trade = TOO_LONG;
  if (Object.keys(problems).length) return { ok: false, problems };
  return { ok: true, data: { name: tidy(name), trade: trade || null, phone, email } };
}

/** The name somebody typed on a repair. */
export function vendorTyped(typed: string): string {
  const name = tidy(typed);
  if (name.length > MAX_VENDOR) throw new MaintenanceError(TOO_LONG, 'vendor');
  return name;
}

/** Whatever its capitals. */
const called = (organizationId: string, name: string) =>
  ({
    organizationId,
    name: { equals: literal(name), mode: 'insensitive' },
  }) satisfies Prisma.VendorWhereInput;

/** The vendor of that name, added if there is none. */
export async function vendorNamed(
  tx: Prisma.TransactionClient,
  organizationId: string,
  typed: string,
) {
  const name = tidy(typed);
  const find = () =>
    tx.vendor.findFirst({ where: called(organizationId, name), orderBy: { id: 'asc' } });
  const known = await find();
  if (known) return known;
  // Somebody else may be adding it at this very moment.
  await tx.vendor.createMany({ data: [{ organizationId, name }], skipDuplicates: true });
  return (await find())!;
}

type DoneBy = { vendorId: string | null; vendorName: string | null };
type Before = DoneBy & { organizationId: string; vendor: { name: string } | null };

/** By whom a repair is done, as its vendor is called today. */
export const vendorOf = ({ vendor, vendorName }: Pick<Before, 'vendor' | 'vendorName'>) =>
  vendor?.name ?? vendorName;

/**
 * Who does a repair now: whoever's name was typed, or nobody. A name that was there before is nobody
 * new, however it is written. Left out, nothing changes.
 */
export async function doneBy(
  tx: Prisma.TransactionClient,
  known: Before,
  typed: string | null | undefined,
): Promise<DoneBy> {
  const before = vendorOf(known);
  const name = typed === undefined ? before : typed;
  if ((name ?? '').toLowerCase() === (before ?? '').toLowerCase())
    return { vendorId: known.vendorId, vendorName: before };
  if (!name) return { vendorId: null, vendorName: null };
  const vendor = await vendorNamed(tx, known.organizationId, name);
  return { vendorId: vendor.id, vendorName: vendor.name };
}

export type VendorRow = VendorInput & {
  id: string;
  /** How many repairs are theirs, how many of those are still to be done, and how many are done. */
  repairs: number;
  open: number;
  done: number;
};

export async function loadVendors(
  organizationId: string,
  client: PrismaClient = db,
): Promise<VendorRow[]> {
  const [vendors, repairs] = await Promise.all([
    client.vendor.findMany({
      where: { organizationId },
      select: { id: true, name: true, trade: true, phone: true, email: true },
    }),
    client.maintenanceRequest.groupBy({
      by: ['vendorId', 'status'],
      where: { organizationId, vendorId: { not: null } },
      _count: { _all: true },
    }),
  ]);
  const byVendor = Map.groupBy(repairs, ({ vendorId }) => vendorId);
  return vendors
    .map((vendor) => {
      const theirs = byVendor.get(vendor.id) ?? [];
      const count = (counts: typeof theirs) =>
        counts.reduce((sum, { _count }) => sum + _count._all, 0);
      return {
        ...vendor,
        repairs: count(theirs),
        open: count(theirs.filter(({ status }) => status !== 'DONE' && status !== 'CANCELLED')),
        done: count(theirs.filter(({ status }) => status === 'DONE')),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

const GONE = 'This vendor was removed.';

/** Adds a vendor, or changes one. Their repairs go by the new name. */
export async function saveVendor(
  organizationId: string,
  id: string | null,
  input: VendorInput,
  client: PrismaClient = db,
): Promise<Saved> {
  return client.$transaction(async (tx): Promise<Saved> => {
    const other = await tx.vendor.findFirst({
      where: { ...called(organizationId, input.name), ...(id && { id: { not: id } }) },
      select: { name: true },
    });
    if (other)
      return {
        problems: {
          name: `${other.name} is on the list already.${id ? ' Merge the two instead.' : ''}`,
        },
      };
    if (!id) {
      await tx.vendor.create({ data: { ...input, organizationId } });
      return { saved: true };
    }
    const known = await tx.vendor.findFirst({ where: { id, organizationId } });
    if (!known) return { problems: {}, message: GONE };
    await tx.vendor.update({ where: { id }, data: input });
    if (known.name !== input.name)
      await tx.maintenanceRequest.updateMany({
        where: { organizationId, vendorId: id },
        data: { vendorName: input.name },
      });
    return { saved: true };
  });
}

/** Whoever gives them a repair waits until this is through. */
const lockVendors = (tx: Prisma.TransactionClient, organizationId: string, ids: string[]) =>
  tx.$queryRaw`SELECT "id" FROM "Vendor" WHERE "organizationId" = ${organizationId} AND "id" = ANY(${ids}) ORDER BY "id" FOR UPDATE`;

/** Makes one of two that are the same: the repairs go to the other, and what it doesn't know of them. */
export async function mergeVendor(
  organizationId: string,
  id: string,
  intoId: string,
  client: PrismaClient = db,
): Promise<Saved> {
  if (!intoId || intoId === id) return { problems: { into: 'Choose a vendor.' } };
  return client.$transaction(async (tx): Promise<Saved> => {
    await lockVendors(tx, organizationId, [id, intoId]);
    const both = await tx.vendor.findMany({ where: { organizationId, id: { in: [id, intoId] } } });
    const from = both.find((vendor) => vendor.id === id);
    const into = both.find((vendor) => vendor.id === intoId);
    if (!from) return { problems: {}, message: GONE };
    if (!into) return { problems: { into: GONE } };
    await tx.maintenanceRequest.updateMany({
      where: { organizationId, vendorId: id },
      data: { vendorId: into.id, vendorName: into.name },
    });
    await tx.vendor.update({
      where: { id: into.id },
      data: {
        trade: into.trade ?? from.trade,
        phone: into.phone ?? from.phone,
        email: into.email ?? from.email,
      },
    });
    await tx.vendor.delete({ where: { id } });
    return { saved: true };
  });
}

/** Takes a vendor off the list. Their repairs still say who did them. */
export async function deleteVendor(
  organizationId: string,
  id: string,
  client: PrismaClient = db,
): Promise<{ message?: string }> {
  return client.$transaction(async (tx) => {
    await lockVendors(tx, organizationId, [id]);
    const known = await tx.vendor.findFirst({ where: { id, organizationId } });
    if (!known) return { message: GONE };
    await tx.maintenanceRequest.updateMany({
      where: { organizationId, vendorId: id },
      data: { vendorId: null, vendorName: known.name },
    });
    await tx.vendor.delete({ where: { id } });
    return {};
  });
}
