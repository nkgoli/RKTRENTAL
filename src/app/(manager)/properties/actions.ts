'use server';

import { revalidatePath } from 'next/cache';
import { requireManagerRole } from '@/lib/auth/access';
import { propertiesDb } from '@/lib/properties/data';
import { parsePropertyInput, parseUnitInput, type FieldErrors } from '@/lib/properties/validation';
import { parseRoiInputs } from '@/lib/properties/roi-inputs';
import { roiReturnPath } from '@/lib/analysis/return-path';
import { unitName } from '@/lib/properties/format';
import { directoryReturn, TODAY } from './navigation';

export type FormState = {
  ok?: boolean;
  message?: string;
  errors?: FieldErrors;
  destination?: string;
  /** What to say there. */
  notice?: 'property-saved' | 'property-analysis-saved';
};

const failed = (errors: FieldErrors): FormState => ({
  errors,
  message: errors._form ?? 'Please fix the highlighted fields.',
});

export async function createPropertyAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireManagerRole();
  const parsed = parsePropertyInput(formData);
  if (!parsed.ok) return failed(parsed.errors);
  const result = await propertiesDb(session.organizationId).createProperty(parsed.data);
  if (!result.ok) return failed(result.errors);
  revalidatePath('/properties');
  revalidatePath('/roi-analysis');
  const back = directoryReturn(String(formData.get('returnTo') ?? ''));
  return { ok: true, destination: back === TODAY ? back : `/properties/${result.id}` };
}

/** Dedicated Edit Property form submits only changed basics and financial leaf patches. */
export async function savePropertyPageAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireManagerRole();
  const propertyId = String(formData.get('propertyId') ?? '');
  const parsed = parsePropertyInput(formData);
  if (!parsed.ok) return failed(parsed.errors);
  const allowed = [
    ...['name', 'type', 'street', 'city', 'state', 'postalCode', 'yearBuilt', 'ownerId'],
    ...['hasSharedLaundry', 'isFloodZone'],
  ];
  let changes: string[];
  try {
    const raw: unknown = JSON.parse(String(formData.get('changedBasics')));
    if (
      !Array.isArray(raw) ||
      !raw.every((key) => typeof key === 'string' && allowed.includes(key))
    )
      throw Error();
    changes = raw;
  } catch {
    return failed({ _form: 'Reload this property and try saving again.' });
  }
  // Opened from Returns & ROI: return there, never to an unvalidated address.
  const returnTo = roiReturnPath(formData.get('returnTo'), propertyId);
  const result = await propertiesDb(session.organizationId).updateProperty(
    propertyId,
    parsed.data,
    changes,
    { syncAnalysis: true },
  );
  if (!result.ok) return failed(result.errors);
  revalidatePath('/properties');
  revalidatePath(`/properties/${propertyId}`, 'layout');
  revalidatePath('/roi-analysis');
  return {
    ok: true,
    destination: returnTo ?? `/properties/${propertyId}`,
    notice: result.analysis ? 'property-analysis-saved' : 'property-saved',
  };
}

export async function updatePropertyRoiAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireManagerRole();
  const propertyId = String(formData.get('propertyId') ?? '');
  const parsed = parseRoiInputs(formData.get('roiInputs'));
  if (!parsed.success) return failed(parsed.errors);
  const result = await propertiesDb(session.organizationId).updateRoiInputs(
    propertyId,
    parsed.data ?? { version: 1, input: {}, options: {} },
  );
  if (!result.ok) return failed(result.errors);
  revalidatePath(`/properties/${propertyId}`);
  revalidatePath('/roi-analysis');
  return { ok: true, message: 'ROI details saved.' };
}

export async function createUnitAction(_prev: FormState, formData: FormData): Promise<FormState> {
  const propertyId = String(formData.get('propertyId') ?? '');
  const session = await requireManagerRole();
  const parsed = parseUnitInput(formData);
  if (!parsed.ok) return failed(parsed.errors);
  const result = await propertiesDb(session.organizationId).createUnit(propertyId, parsed.data, {
    id: session.subjectId,
    name: session.name,
  });
  if (!result.ok) return failed(result.errors);
  revalidatePath(`/properties/${propertyId}`);
  return { ok: true, message: `${unitName(parsed.data.number ?? '')} added.` };
}
