import type { Offered } from '@/lib/listings/core';

/** The day these homes are looked at. */
export const TODAY = '2026-12-24';

/** A home of a landlord, as everybody sees it. */
export const offeredHome = (over: Partial<Offered> = {}): Offered => ({
  slug: '2-bed-apartment-in-austin-a2b3',
  title: '1 Maple St, Unit 3A',
  place: 'Austin, TX 78701',
  kind: '2-bed apartment in Austin',
  size: '2 beds · 1 bath · 900 sq ft',
  rentCents: 185_000,
  depositCents: 185_000,
  moveInFeeCents: null,
  freeOn: null,
  pets: 'CATS',
  features: ['Dishwasher', 'Shared laundry'],
  text: 'Bright rooms on a quiet street.',
  phone: '(512) 555-0100',
  photos: [
    { id: 'living', width: 1600, height: 1000 },
    { id: 'kitchen', width: 900, height: 1200 },
    { id: 'door', width: 600, height: 400 },
  ],
  ...over,
});
