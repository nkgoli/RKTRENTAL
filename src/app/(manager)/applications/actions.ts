'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireArea } from '@/lib/auth/access';
import { chooseApplicant } from '@/lib/leasing/applicants';
import { applicationsRedirectUrl } from '@/lib/screening/redirect';
import { orderReport } from '@/lib/screening/review';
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
  const { organizationId } = await requireArea('LEASING');
  const applicationId = value(formData, 'applicationId');
  if (!applicationId) throw new Error('Application is required');
  await orderReport(organizationId, applicationId);
  showResult(formData, applicationId, 'screening');
}

export async function approveApplicant(formData: FormData) {
  const session = await requireArea('LEASING');
  const applicationId = value(formData, 'applicationId');
  if (!applicationId) throw new Error('Application is required');
  await chooseApplicant(session, applicationId, true);
  showResult(formData, applicationId, 'approved');
}
