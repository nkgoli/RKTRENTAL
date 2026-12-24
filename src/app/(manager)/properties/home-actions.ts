'use server';

import { requireManagerRole } from '@/lib/auth/access';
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
