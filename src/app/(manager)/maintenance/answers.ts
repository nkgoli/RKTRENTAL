import { revalidatePath } from 'next/cache';
import { NextResponse } from 'next/server';
import { MaintenanceError, type RepairPart } from '@/lib/maintenance/error';

/** What the forms of a repair are answered. */
export type RepairAnswer = {
  error?: string;
  /** Where that is, if it is about one field. */
  field?: RepairPart;
  message?: string;
};

export const answer = <T extends RepairAnswer>(body: T) =>
  NextResponse.json(body, { headers: { 'Cache-Control': 'no-store' } });

/** What to put right first, or `otherwise` where that is nothing somebody could have known. */
export function refusal(error: unknown, otherwise: string) {
  if (error instanceof MaintenanceError)
    return answer({ error: error.message, field: error.field });
  console.error('A repair could not be saved', error);
  return answer({ error: otherwise });
}

/** Every page that lists the repairs of these properties. */
export function refreshLists(propertyIds: Iterable<string>) {
  revalidatePath('/maintenance');
  for (const id of new Set(propertyIds)) {
    revalidatePath(`/properties/${id}`);
    revalidatePath(`/properties/${id}/maintenance`);
  }
}
