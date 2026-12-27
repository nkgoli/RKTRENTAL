'use server';

import { requireArea } from '@/lib/auth/access';
import { emailLogins } from '@/lib/auth/invite-result';
import { leaseProblems } from '@/lib/leases/error';
import {
  addPerson,
  changeDays,
  makePrimary,
  moveOut,
  othersToAdd,
  putBack,
  removePerson,
  type OtherTenant,
} from '@/lib/leases/people';
import { parseNewPerson, readDay, readFollows } from '@/lib/leases/people-fields';
import { moveOutTenant, TenantServiceError } from '@/lib/tenants/service';
import { change, type Saved } from './saved';

/** Everybody who isn't on a lease yet, for whoever adds one of them. */
export async function othersToAddAction(leaseId: string): Promise<OtherTenant[]> {
  const session = await requireArea('LEASING');
  return othersToAdd(session.organizationId, String(leaseId));
}

/** Somebody moves in with the others. */
export async function addPersonAction(
  leaseId: string,
  data: FormData,
): Promise<{ saved: true; name: string; emails: string[] } | ReturnType<typeof leaseProblems>> {
  const session = await requireArea('LEASING');
  const read = parseNewPerson(data);
  if (!read.ok) return { problems: read.problems };
  try {
    const added = await addPerson(session.organizationId, String(leaseId), read.data, {
      ...readFollows(data),
      actorName: session.name,
    });
    const reachable = data.get('login') === 'on' && added.email ? [added] : [];
    return { saved: true, name: added.name, emails: await emailLogins(session, reachable) };
  } catch (error) {
    return leaseProblems(error);
  }
}

/** Somebody moved out, and the lease goes on for the others. */
export async function moveOutPersonAction(
  leaseId: string,
  tenantId: string,
  data: FormData,
): Promise<Saved> {
  const session = await requireArea('LEASING');
  const problems = {};
  const left = readDay(data, 'left', problems);
  if (!left) return { problems };
  const options = { ...readFollows(data), actorName: session.name };
  return change(() =>
    moveOut(session.organizationId, String(leaseId), String(tenantId), left, options),
  );
}

/** Everybody moved out with them, so the lease is over. */
export async function moveOutAllAction(
  leaseId: string,
  tenantId: string,
  data: FormData,
): Promise<Saved> {
  const session = await requireArea('LEASING');
  const problems = {};
  const left = readDay(data, 'left', problems);
  if (!left) return { problems };
  const [lease, tenant] = [String(leaseId), String(tenantId)];
  const { organizationId, name } = session;
  try {
    await moveOutTenant(organizationId, tenant, lease, undefined, undefined, left, name);
    return { saved: true };
  } catch (error) {
    if (!(error instanceof TenantServiceError)) throw error;
    return { problems: error.errors, message: error.message };
  }
}

/** Somebody was entered by mistake. */
export async function removePersonAction(
  leaseId: string,
  tenantId: string,
  data: FormData,
): Promise<Saved> {
  const session = await requireArea('LEASING');
  const options = { ...readFollows(data), actorName: session.name };
  return change(() =>
    removePerson(session.organizationId, String(leaseId), String(tenantId), options),
  );
}

/** Somebody hasn't moved out after all. */
export async function putBackPersonAction(
  leaseId: string,
  tenantId: string,
  data: FormData,
): Promise<Saved> {
  const session = await requireArea('LEASING');
  const options = { ...readFollows(data), actorName: session.name };
  return change(() => putBack(session.organizationId, String(leaseId), String(tenantId), options));
}

/** Somebody moved in or out on another day. What isn't on the form stays as it is. */
export async function changeDaysAction(
  leaseId: string,
  tenantId: string,
  data: FormData,
): Promise<Saved> {
  const session = await requireArea('LEASING');
  const problems = {};
  const days = {
    ...(data.has('joined') && { joined: readDay(data, 'joined', problems) }),
    ...(data.has('left') && { left: readDay(data, 'left', problems) }),
  };
  if (Object.keys(problems).length) return { problems };
  const { organizationId, name: actorName } = session;
  return change(() =>
    changeDays(organizationId, String(leaseId), String(tenantId), days, { actorName }),
  );
}

/** Whom to call first. */
export async function makePrimaryAction(leaseId: string, tenantId: string): Promise<Saved> {
  const session = await requireArea('LEASING');
  const { organizationId, name: actorName } = session;
  return change(() =>
    makePrimary(organizationId, String(leaseId), String(tenantId), { actorName }),
  );
}
