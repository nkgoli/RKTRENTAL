'use server';

import { requireArea } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
import { analysisService } from '@/lib/analysis/service';
import { actualReturnsService } from '@/lib/returns/actual-service';

export async function loadRoiDraftAction(propertyId: string) {
  return analysisService(await requireArea('MONEY'), db).loadDraft(propertyId);
}
export async function loadSavedRoiAnalysisAction(propertyId: string) {
  return analysisService(await requireArea('MONEY'), db).loadSaved(propertyId);
}
/** Recorded returns for one property and inclusive `from`/`to` days; read-only. */
export async function loadActualReturnsAction(request: unknown) {
  return actualReturnsService(await requireArea('MONEY'), db).load(request);
}
export async function saveRoiAnalysisAction(request: unknown) {
  return analysisService(await requireArea('MONEY'), db).save(request);
}
export async function deleteRoiAnalysisAction(request: unknown) {
  return analysisService(await requireArea('MONEY'), db).remove(request);
}
