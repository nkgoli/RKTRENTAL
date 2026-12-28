'use server';

import { revalidatePath } from 'next/cache';
import { requireArea } from '@/lib/auth/access';
import {
  deleteVendor,
  mergeVendor,
  parseVendor,
  saveVendor,
  type VendorProblems,
} from '@/lib/maintenance/vendors';

type Saved = { saved: true } | { problems: VendorProblems; message?: string };

/** Every page that says who does a repair. */
const refreshRepairs = () => revalidatePath('/maintenance', 'layout');

/** Adds a vendor, or saves what changed about one. */
export async function saveVendorAction(id: string | null, form: FormData): Promise<Saved> {
  const { organizationId } = await requireArea('REPAIRS');
  const vendor = parseVendor(form);
  if (!vendor.ok) return { problems: vendor.problems };
  const saved = await saveVendor(organizationId, id === null ? null : String(id), vendor.data);
  refreshRepairs();
  return saved;
}

/** Makes one of a vendor who is on the list twice. */
export async function mergeVendorAction(id: string, form: FormData): Promise<Saved> {
  const { organizationId } = await requireArea('REPAIRS');
  const saved = await mergeVendor(organizationId, String(id), String(form.get('into') ?? ''));
  refreshRepairs();
  return saved;
}

export async function deleteVendorAction(id: string): Promise<{ message?: string }> {
  const { organizationId } = await requireArea('REPAIRS');
  const deleted = await deleteVendor(organizationId, String(id));
  refreshRepairs();
  return deleted;
}
