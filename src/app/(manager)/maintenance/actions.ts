'use server';

import { requireArea } from '@/lib/auth/access';
import { changeComment, deleteComment } from '@/lib/maintenance/comments';
import { MaintenanceError } from '@/lib/maintenance/error';
import { deleteRepair, loadRepairRemoval, type RepairRemoval } from '@/lib/maintenance/remove';

/** What the office wrote on a repair, put right. */
export async function saveCommentAction(
  id: string,
  data: FormData,
): Promise<{ saved: true } | { problems: { comment?: string }; message?: string }> {
  const session = await requireArea('REPAIRS');
  try {
    await changeComment(session, String(id), String(data.get('comment') ?? ''));
    return { saved: true };
  } catch (error) {
    if (!(error instanceof MaintenanceError)) throw error;
    return error.field === 'comment'
      ? { problems: { comment: error.message } }
      : { problems: {}, message: error.message };
  }
}

export async function deleteCommentAction(id: string): Promise<{ message?: string }> {
  const session = await requireArea('REPAIRS');
  try {
    await deleteComment(session, String(id));
    return {};
  } catch (error) {
    if (!(error instanceof MaintenanceError)) throw error;
    return { message: error.message };
  }
}

/** Whether a repair can be deleted, and what is deleted with it. Null if it is gone. */
export async function loadRepairRemovalAction(id: string): Promise<RepairRemoval | null> {
  return loadRepairRemoval(await requireArea('REPAIRS'), String(id));
}

/** Deletes a repair entered by mistake. `named`: what the question said is deleted with it. */
export async function deleteRepairAction(
  id: string,
  named: string[],
): Promise<{ deleted: true } | { removal: RepairRemoval } | null> {
  const session = await requireArea('REPAIRS');
  return deleteRepair(session, String(id), Array.isArray(named) ? named.map(String) : []);
}
