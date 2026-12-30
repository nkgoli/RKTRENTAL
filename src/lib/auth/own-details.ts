import type { PrismaClient } from '@prisma/client';
import { db } from '@/lib/db/client';
import { validPhone } from '@/lib/tenants/validation';
import type { AuthSession } from './session';
import { NAME_LENGTH } from './sign-up-fields';

/** What somebody on the team says about themselves. Nothing is left empty but the phone. */
export type OwnDetails = { name: string; phone: string };
export type DetailErrors = Partial<Record<keyof OwnDetails, string>>;
export type OwnProfile = OwnDetails & {
  /** What the company is called, unless they do business in their own name. */
  company: string;
  /** Tenants are given their own number, as the company has none. */
  isCalled: boolean;
};
type Person = Pick<AuthSession, 'subjectId' | 'organizationId'>;

export async function ownDetails(
  { subjectId, organizationId }: Person,
  client: Pick<PrismaClient, 'user'> = db,
): Promise<OwnProfile | null> {
  const user = await client.user.findFirst({
    where: { id: subjectId, organizationId, role: { in: ['MANAGER', 'HELPER'] } },
    select: {
      ...{ name: true, phone: true, role: true },
      organization: { select: { name: true, phone: true } },
    },
  });
  if (!user) return null;
  const { name, phone, organization } = user;
  const runsIt = user.role === 'MANAGER';
  return {
    name,
    phone: phone ?? '',
    company: runsIt && organization.name === name ? '' : organization.name,
    isCalled: runsIt && !organization.phone,
  };
}

export function detailErrors({ name, phone }: OwnDetails): DetailErrors | null {
  const errors: DetailErrors = {};
  if (!name) errors.name = 'Enter your name.';
  else if (name.length > NAME_LENGTH) errors.name = `Use no more than ${NAME_LENGTH} characters.`;
  if (phone && (phone.length > 40 || !validPhone(phone)))
    errors.phone = 'Enter a valid phone number.';
  return Object.keys(errors).length ? errors : null;
}

/**
 * Keeps them. They are no change to the login, so nobody is signed out (`hydrateCurrentSession`). A
 * company that bears a manager's own name goes on bearing it.
 */
export async function saveOwnDetails(
  { subjectId, organizationId }: Person,
  { name, phone }: OwnDetails,
  client: Pick<PrismaClient, '$executeRaw'> = db,
): Promise<void> {
  await client.$executeRaw`WITH before AS (
      SELECT id, name FROM "User"
      WHERE id = ${subjectId} AND "organizationId" = ${organizationId}
        AND role IN ('MANAGER', 'HELPER')
    ), who AS (
      UPDATE "User" SET name = ${name}, phone = ${phone || null} FROM before
      WHERE "User".id = before.id
      RETURNING "User"."organizationId", "User".role, before.name AS was
    )
    UPDATE "Organization" SET name = ${name} FROM who
    WHERE id = who."organizationId" AND who.role = 'MANAGER' AND "Organization".name = who.was`;
}
