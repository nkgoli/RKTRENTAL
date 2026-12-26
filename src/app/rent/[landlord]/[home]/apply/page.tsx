import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SendPage } from '@/components/rent/SendPage';
import { applyMode } from '@/lib/listings/apply';
import { listingHref } from '@/lib/listings/core';
import { HIDDEN, homeAt, type HomeParams } from '../found';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Apply', robots: HIDDEN };

/** Where somebody asks for the link to apply for a home. */
export default async function AskToApplyPage({ params }: HomeParams) {
  const { landlord: slug, home: at } = await params;
  const found = await homeAt(slug, at);
  // Its page says why.
  if (!found.home || (await applyMode(found.listing.organizationId)) === 'off')
    redirect(listingHref(slug, at));
  return <SendPage about="application" landlord={found.landlord} home={found.home} />;
}
