import { cache } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { openHome } from '@/lib/listings/offered';

/** The home an address is about, looked up once for the page and what is said about it. */
export const homeAt = cache(
  async (landlord: string, home: string) => (await openHome(landlord, home)) ?? notFound(),
);

export type HomeParams = { params: Promise<{ landlord: string; home: string }> };

/** For what nobody has to find. */
export const HIDDEN = { index: false, follow: false } satisfies Metadata['robots'];
