'use server';

import { requireArea, requireManagerRole, requireTeam } from '@/lib/auth/access';
import { emailLogins } from '@/lib/auth/invite-result';
import { bringInLease } from '@/lib/leases/bring-in';
import { parseSignedLease, type SignedLeaseProblems } from '@/lib/leases/bring-in-fields';
import { leaseProblems } from '@/lib/leases/service';
import { recordRepair, RepairInputError } from '@/lib/maintenance/record';
import { parseRepairInput, type RepairProblems } from '@/lib/maintenance/stages';
import { repairChanged } from '@/lib/notifications/repair-news';
import { propertiesDb, type WriteResult } from '@/lib/properties/data';
import { deletePlace, loadRemoval, type Place, type Removal } from '@/lib/properties/removal';
import { parseUnitInput, type FieldErrors, type UnitInput } from '@/lib/properties/validation';
import { loadToday } from '@/lib/today/load';
import type { Today } from '@/lib/today/tasks';

/** The homes as they stand now, and what waits, after something was saved. */
export async function loadTodayAction(): Promise<Today> {
  return loadToday(await requireTeam());
}

/** What an action that changes a home or its property answers. */
export type PlaceSaved = { saved: true } | { problems: FieldErrors; message?: string };

function answer(result: WriteResult): PlaceSaved {
  if (result.ok) return { saved: true };
  const { _form: message, ...problems } = result.errors;
  return { problems, message };
}

/** Whatever was sent, one of the two. */
const placeOf = (place: Place): Place =>
  'unitId' in place ? { unitId: String(place.unitId) } : { propertyId: String(place.propertyId) };

/** What a home is like now, for the form that changes it. */
export async function loadFactsAction(unitId: string): Promise<UnitInput | null> {
  const { organizationId } = await requireManagerRole();
  return propertiesDb(organizationId).getFacts(String(unitId));
}

export async function saveFactsAction(unitId: string, data: FormData): Promise<PlaceSaved> {
  const { organizationId, subjectId, name } = await requireManagerRole();
  const parsed = parseUnitInput(data);
  if (!parsed.ok) return { problems: parsed.errors };
  const by = { id: subjectId, name };
  return answer(await propertiesDb(organizationId).updateUnit(String(unitId), parsed.data, by));
}

/** Takes a unit or a whole property off every list, or puts it back. */
export async function archiveAction(place: Place, archived: boolean): Promise<PlaceSaved> {
  const { organizationId } = await requireManagerRole();
  const properties = propertiesDb(organizationId);
  const what = placeOf(place);
  return answer(
    'unitId' in what
      ? await properties.setUnitArchived(what.unitId, archived === true)
      : await properties.setPropertyArchived(what.propertyId, archived === true),
  );
}

/** What stands in the way of deleting something, and what is deleted with it. Null if it is gone. */
export async function loadRemovalAction(place: Place): Promise<Removal | null> {
  const { organizationId } = await requireManagerRole();
  return loadRemoval(organizationId, placeOf(place));
}

/** Deletes what was added by mistake. `named`: what the question said is deleted with it. */
export async function deletePlaceAction(
  place: Place,
  named: string[],
): Promise<{ deleted: true } | { removal: Removal } | { problem: string }> {
  const { organizationId } = await requireManagerRole();
  const words = Array.isArray(named) ? named.map(String) : [];
  return (
    (await deletePlace(organizationId, placeOf(place), words)) ?? {
      problem: 'This was deleted already. Reload the page.',
    }
  );
}

/** Adds a repair to a home, or saves how far one is. */
export async function saveRepairAction(
  target: { unitId: string } | { requestId: string },
  data: FormData,
): Promise<{ saved: true; requestId: string } | { problems: RepairProblems; message?: string }> {
  const session = await requireArea('REPAIRS');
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

/** Adds tenants to a home with the lease they signed on paper or in another app. */
export async function addTenantsAction(
  unitId: string,
  data: FormData,
): Promise<
  | { saved: true; leaseId: string; emails: string[] }
  | { problems: SignedLeaseProblems; message?: string }
> {
  const session = await requireArea('LEASING');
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
    return leaseProblems(error);
  }
}
