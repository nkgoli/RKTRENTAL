'use server';

import { requireArea } from '@/lib/auth/access';
import { changeLastDay, reopenEnded } from '@/lib/leases/ended';
import { removeNotice } from '@/lib/leases/events';
import { parseIsoDate } from '@/lib/tenants/validation';
import { change, type Saved } from './saved';

/** A lease that was ended goes on after all. */
export async function reopenEndedAction(leaseId: string): Promise<Saved> {
  const session = await requireArea('LEASING');
  return change(() => reopenEnded(session.organizationId, String(leaseId), session.name));
}

/** It ended on another day. */
export async function changeLastDayAction(leaseId: string, data: FormData): Promise<Saved> {
  const session = await requireArea('LEASING');
  const day = parseIsoDate(String(data.get('left') ?? ''));
  if (!day) return { problems: { left: 'Enter a valid date.' } };
  return change(() => changeLastDay(session.organizationId, String(leaseId), day, session.name));
}

/** Nobody is leaving after all. */
export async function removeNoticeAction(leaseId: string): Promise<Saved> {
  const session = await requireArea('LEASING');
  return change(() => removeNotice(session.organizationId, String(leaseId), session.name));
}
