'use server';

import { requireManagerRole } from '@/lib/auth/access';
import { AccountError, EmailTakenError } from '@/lib/auth/accounts';
import { inviteResult } from '@/lib/auth/invite-result';
import { db } from '@/lib/db/client';
import type { LandlordSigner } from '@/lib/esign/signers';
import type { InviteResult } from '@/lib/mail/status';
import {
  inviteOwner,
  removeOwner,
  saveOwner,
  turnOffOwnerLogin,
  type SavedOwner,
} from '@/lib/owners/service';
import { parseOwnerInput } from '@/lib/owners/validation';
import { propertiesDb } from '@/lib/properties/data';

export type OwnerProblems = Partial<Record<'name' | 'email' | 'phone', string>>;
type Saved = { owner: SavedOwner } | { problems: OwnerProblems; message?: string };

/** Adds an owner, or saves what changed about one. */
export async function saveOwnerAction(ownerId: string | null, form: FormData): Promise<Saved> {
  const { organizationId } = await requireManagerRole();
  const parsed = parseOwnerInput(form);
  if (!parsed.ok) return { problems: parsed.errors };
  try {
    const id = ownerId === null ? null : String(ownerId);
    return { owner: await saveOwner(organizationId, id, parsed.data) };
  } catch (error) {
    if (error instanceof EmailTakenError) return { problems: { email: error.message } };
    if (error instanceof AccountError) return { problems: {}, message: error.message };
    throw error;
  }
}

/** Emails an owner the link to choose a password. */
export async function inviteOwnerAction(ownerId: string): Promise<InviteResult> {
  const session = await requireManagerRole();
  return inviteResult(session, (channel) => inviteOwner(session, String(ownerId), channel));
}

/** Tells why it can't be done, if it can't. */
async function done(run: () => Promise<void>): Promise<{ message?: string }> {
  try {
    await run();
    return {};
  } catch (error) {
    if (error instanceof AccountError) return { message: error.message };
    throw error;
  }
}

export async function removeOwnerAction(ownerId: string): Promise<{ message?: string }> {
  const { organizationId } = await requireManagerRole();
  return done(() => removeOwner(organizationId, String(ownerId)));
}

/** Turns off an owner's login, or takes back the invite to one. */
export async function turnOffOwnerLoginAction(ownerId: string): Promise<{ message?: string }> {
  const { organizationId } = await requireManagerRole();
  return done(() => turnOffOwnerLogin(organizationId, String(ownerId)));
}

export type OwnerChoice = {
  owner: LandlordSigner;
  /** Whom a lease names as the landlord while the property has no owner. */
  company: string;
};

/** Makes somebody the owner of a property, who then signs its leases. */
export async function chooseOwnerAction(
  propertyId: string,
  ownerId: string,
): Promise<OwnerChoice | { message: string }> {
  const { organizationId, subjectId } = await requireManagerRole();
  const saved = await propertiesDb(organizationId).setOwner(String(propertyId), String(ownerId));
  if (!saved.ok) return { message: Object.values(saved.errors)[0] ?? 'Choose another owner.' };
  const { organization, ...owner } = await db.user.findFirstOrThrow({
    where: { id: String(ownerId), organizationId },
    select: { name: true, email: true, role: true, organization: { select: { name: true } } },
  });
  return { owner: { ...owner, you: ownerId === subjectId }, company: organization.name };
}
