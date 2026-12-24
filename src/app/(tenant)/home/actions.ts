'use server';

import { requireTenantRole } from '@/lib/auth/access';
import type { Offer } from '@/lib/homes/types';
import { answerOffer, OfferError } from '@/lib/leasing/offers';

/** What a tenant says to the new lease they were offered. */
export async function answerOfferAction(
  offerId: string,
  answer: NonNullable<Offer['answer']>,
): Promise<{ problem: string } | null> {
  const session = await requireTenantRole();
  try {
    await answerOffer(session, String(offerId), answer === 'agreed' ? 'AGREED' : 'DECLINED');
    return null;
  } catch (error) {
    if (error instanceof OfferError) return { problem: error.message };
    throw error;
  }
}
