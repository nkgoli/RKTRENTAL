'use server';

import { requireManagerRole, requireManagerWriteRole } from '@/lib/auth/access';
import { inviteTenant } from '@/lib/auth/accounts';
import { inviteResult } from '@/lib/auth/invite-result';
import type { AuthSession } from '@/lib/auth/session';
import { bringInLease } from '@/lib/leases/bring-in';
import { parseSignedLease, type SignedLeaseProblems } from '@/lib/leases/bring-in-fields';
import { LeaseServiceError } from '@/lib/leases/service';
import { mailProblem } from '@/lib/mail/status';
import { recordRepair, RepairInputError } from '@/lib/maintenance/record';
import { parseRepairInput, type RepairProblems } from '@/lib/maintenance/stages';
import { repairChanged } from '@/lib/notifications/repair-news';
import { loadToday } from '@/lib/today/load';
import type { Today } from '@/lib/today/tasks';

/** The homes as they stand now, and what waits, after something was saved. */
export async function loadTodayAction(): Promise<Today> {
  return loadToday(await requireManagerRole());
}

/** Adds a repair to a home, or saves how far one is. */
export async function saveRepairAction(
  target: { unitId: string } | { requestId: string },
  data: FormData,
): Promise<{ saved: true; requestId: string } | { problems: RepairProblems; message?: string }> {
  const session = await requireManagerRole();
  const parsed = parseRepairInput(data, new Date());
  if (!parsed.ok) return { problems: parsed.problems };
  try {
    const { requestId, changed } = await recordRepair(
      session,
      'requestId' in target
        ? { requestId: String(target.requestId) }
        : { unitId: String(target.unitId) },
      parsed.data,
    );
    if (changed) repairChanged(session, requestId);
    return { saved: true, requestId };
  } catch (error) {
    if (!(error instanceof RepairInputError)) throw error;
    return error.field
      ? { problems: { [error.field]: error.message } }
      : { problems: {}, message: error.message };
  }
}

/** Emails tenants the link to choose a password, and says what went wrong with that. */
async function emailLogins(session: AuthSession, tenants: { id: string; name: string }[]) {
  const problems: string[] = [];
  for (const { id, name } of tenants) {
    const { mail, message } = await inviteResult(session, (channel) =>
      inviteTenant(session, id, channel),
    );
    const problem = message ? `No login for ${name}: ${message}` : mailProblem(mail ?? null, name);
    if (problem) problems.push(problem);
  }
  return problems;
}

/** Adds tenants to a home with the lease they signed on paper or in another app. */
export async function addTenantsAction(
  unitId: string,
  data: FormData,
): Promise<
  | { saved: true; leaseId: string; emails: string[] }
  | { problems: SignedLeaseProblems; message?: string }
> {
  const session = await requireManagerWriteRole();
  const parsed = parseSignedLease(data, new Date());
  if (!parsed.ok) return { problems: parsed.problems };
  try {
    const { leaseId, tenants } = await bringInLease(
      session.organizationId,
      String(unitId),
      parsed.data,
      session.name,
    );
    const emails =
      data.get('login') === 'on'
        ? await emailLogins(
            session,
            tenants.filter(({ email }) => email),
          )
        : [];
    return { saved: true, leaseId, emails };
  } catch (error) {
    if (!(error instanceof LeaseServiceError)) throw error;
    // The home itself is no field of the form.
    return error.field && error.field !== 'unitId'
      ? { problems: { [error.field]: error.message } }
      : { problems: {}, message: error.message };
  }
}
