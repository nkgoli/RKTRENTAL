'use server';

import { redirect } from 'next/navigation';
import { requireTenantRole } from '@/lib/auth/access';
import { submitRent } from './submission';
import {
  addPaymentMethod,
  dropAutopay,
  TenantPayError,
  type PayMethodType,
} from '@/lib/tenant-pay';

const text = (data: FormData, name: string) => String(data.get(name) ?? '').trim();

function back(notice: string): never {
  redirect(`/pay?notice=${notice}`);
}

const methodOf = (value: string): PayMethodType | null =>
  value === 'card' || value === 'ach' ? value : null;

export async function payRentAction(data: FormData) {
  const session = await requireTenantRole();
  back(await submitRent(data, session));
}

export async function addPaymentMethodAction(data: FormData) {
  const session = await requireTenantRole();
  if (!session.tenantId) back('method-failed');
  const method = methodOf(text(data, 'method'));
  if (!method) back('invalid-method');
  try {
    await addPaymentMethod({
      organizationId: session.organizationId,
      tenantId: session.tenantId,
      method,
      providerToken: text(data, 'providerToken'),
    });
    back('method-added');
  } catch (error) {
    if (error instanceof TenantPayError) back('method-failed');
    throw error;
  }
}

/** The tenant has read that autopay is gone. */
export async function dismissAutopayAction() {
  const session = await requireTenantRole();
  if (session.tenantId) await dropAutopay(session.organizationId, session.tenantId);
  redirect('/pay');
}
