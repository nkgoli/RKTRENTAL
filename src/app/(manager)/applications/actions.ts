'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireManagerWriteRole } from '@/lib/auth/access';
import { applicationsRedirectUrl } from '@/lib/screening/redirect';
import { decideOn, orderReport } from '@/lib/screening/review';
import { scopeFilterFrom } from '@/lib/workspace/scope';

function value(formData: FormData, key: string) {
  const item = formData.get(key);
  return typeof item === 'string' ? item.trim() : '';
}

/** Back to the applicant, with a word about what was done. */
function showResult(formData: FormData, applicationId: string, notice: string): never {
  revalidatePath('/applications');
  const scope = scopeFilterFrom({
    propertyId: value(formData, 'propertyId'),
    unitId: value(formData, 'unitId'),
  });
  redirect(
    applicationsRedirectUrl(applicationId, notice, scope).replace(
      '/applications?',
      '/applications/result?',
    ),
  );
}

export async function requestScreening(formData: FormData) {
  const { organizationId } = await requireManagerWriteRole();
  const applicationId = value(formData, 'applicationId');
  if (!applicationId) throw new Error('Application is required');
  await orderReport(organizationId, applicationId);
  showResult(formData, applicationId, 'screening');
}

export async function recordDecision(formData: FormData) {
  const session = await requireManagerWriteRole();
  const applicationId = value(formData, 'applicationId');
  const decision = value(formData, 'decision');
  const reason = value(formData, 'reason');
  if (!applicationId || !reason)
    throw new Error('Application, decision and written screening reason are required');
  if (decision !== 'APPROVED' && decision !== 'DECLINED')
    throw new Error('Invalid application decision');
  await decideOn(session, applicationId, decision, reason);
  showResult(formData, applicationId, decision.toLowerCase());
}
