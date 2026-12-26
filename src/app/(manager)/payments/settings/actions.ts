'use server';

import { revalidatePath } from 'next/cache';
import { requireManagerRole } from '@/lib/auth/access';
import { setLateFees } from '@/lib/ledger/automatic-fees';
import { setUpOnline, stopOnline } from '@/lib/payments/accounts';
import { changePaymentSettings } from '@/lib/payments/settings';

type Saved = { problem?: string };
const NOT_SAVED = 'That was not saved. Try again.';

/**
 * Opens the landlord's account at Stripe, or takes the one back that they switched off. Turned off, no
 * tenant can pay online any more.
 */
export async function setOnlineAction(on: boolean): Promise<Saved> {
  const session = await requireManagerRole();
  if (typeof on !== 'boolean') return { problem: NOT_SAVED };
  try {
    if (!on) await stopOnline(session.organizationId);
    else if (!(await setUpOnline(session)))
      return { problem: 'This server isn’t connected to Stripe.' };
  } catch (error) {
    console.error('Online payments could not be switched', error);
    return { problem: 'Stripe can’t be reached. Try again later.' };
  }
  revalidatePath('/payments/settings');
  return {};
}

/** Whether tenants can pay by card, and not only from a bank account. */
export async function setCardsAction(on: boolean): Promise<Saved> {
  const { organizationId } = await requireManagerRole();
  if (typeof on !== 'boolean') return { problem: NOT_SAVED };
  await changePaymentSettings(organizationId, { takesCards: on });
  revalidatePath('/payments/settings');
  return {};
}

/** Whether tenants pay what a credit card costs, on top of the rent. */
export async function setCardFeeAction(on: boolean): Promise<Saved> {
  const { organizationId } = await requireManagerRole();
  if (typeof on !== 'boolean') return { problem: NOT_SAVED };
  await changePaymentSettings(organizationId, { passProcessingFees: on });
  revalidatePath('/payments/settings');
  return {};
}

/** Turns automatic late fees on or off for every lease. The hourly round adds them. */
export async function setLateFeesAction(on: boolean): Promise<Saved> {
  const { organizationId } = await requireManagerRole();
  if (typeof on !== 'boolean') return { problem: NOT_SAVED };
  await setLateFees(organizationId, on);
  revalidatePath('/payments/settings');
  return {};
}
