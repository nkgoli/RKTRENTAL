'use server';

import { redirect } from 'next/navigation';
import { requireManagerRole } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
import { saveGroupSettings } from '@/lib/integrations/service';
import { SettingsError } from '@/lib/integrations/settings';
import { ChargeInputError, createCharge, toCents } from '@/lib/ledger';
import { withUnit } from './scope';

const text = (data: FormData, name: string) => String(data.get(name) ?? '').trim();

/** Saves the org-wide screening defaults from the property Applications tab and returns to it. */
export async function saveApplicationSettingsAction(data: FormData) {
  const session = await requireManagerRole();
  const propertyId = text(data, 'propertyId');
  const unitId = text(data, 'unitId') || undefined;
  const back = (notice: string): never =>
    redirect(withUnit(`/properties/${propertyId}/applications`, unitId, { notice }));
  try {
    await saveGroupSettings(
      session.organizationId,
      'screening',
      { defaultPackage: text(data, 'defaultPackage'), applicantConsent: text(data, 'applicantConsent') },
      db.providerConnection,
    );
  } catch (error) {
    if (error instanceof SettingsError) return back('settings-invalid');
    throw error;
  }
  return back('settings-saved');
}

/** Adds a one-off charge from the property Payments tab; access is enforced by createCharge. */
export async function createPropertyChargeAction(data: FormData) {
  const session = await requireManagerRole();
  const propertyId = text(data, 'propertyId');
  const unitId = text(data, 'unitId') || undefined;
  const back = (notice: string): never =>
    redirect(withUnit(`/properties/${propertyId}/payments`, unitId, { notice }));
  const amount = text(data, 'amount').replace(/[$,\s]/g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(amount) || toCents(amount) <= 0) return back('invalid-amount');
  const date = text(data, 'dueDate');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return back('charge-invalid');
  try {
    await createCharge({
      organizationId: session.organizationId,
      propertyId,
      unitId,
      leaseId: text(data, 'leaseId'),
      kind: text(data, 'kind'),
      description: text(data, 'description'),
      dueDate: new Date(`${date}T00:00:00.000Z`),
      amountCents: toCents(amount),
    });
  } catch (error) {
    if (error instanceof ChargeInputError) return back('charge-invalid');
    throw error;
  }
  return back('charge-created');
}
