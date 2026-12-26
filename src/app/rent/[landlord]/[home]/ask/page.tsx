import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SendPage } from '@/components/rent/SendPage';
import { listingHref } from '@/lib/listings/core';
import { HIDDEN, homeAt, type HomeParams } from '../found';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Ask a question', robots: HIDDEN };

/** Where somebody asks about a home. */
export default async function AskPage({ params }: HomeParams) {
  const { landlord: slug, home: at } = await params;
  const { landlord, home } = await homeAt(slug, at);
  if (!home) redirect(listingHref(slug, at));
  return <SendPage about="question" landlord={landlord} home={home} />;
}
