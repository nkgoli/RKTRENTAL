import { cache } from 'react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Logo } from '@/components/company/Logo';
import { EmptyState } from '@/components/RouteStates';
import { Frame } from '@/components/rent/Frame';
import { Homes } from '@/components/rent/Homes';
import styles from '@/components/rent/rent.module.css';
import { openHomes } from '@/lib/listings/offered';

export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ landlord: string }> };
const homesOf = cache(async (landlord: string) => (await openHomes(landlord)) ?? notFound());

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { landlord, homes } = await homesOf((await params).landlord);
  return {
    title: `Homes for rent | ${landlord.name}`,
    description: `Homes for rent by ${landlord.name}`,
    robots: homes.length ? undefined : { index: false, follow: false },
  };
}

/** Every home of a landlord that is free, for everybody. */
export default async function LandlordPage({ params }: Params) {
  const { landlord, homes } = await homesOf((await params).landlord);
  return (
    <Frame landlord={landlord} bare>
      <header className={styles.heading}>
        {landlord.logo && <Logo logo={landlord.logo} width={240} height={64} />}
        <h1>{landlord.name}</h1>
        {homes.length > 0 && (
          <p>{homes.length === 1 ? '1 home for rent' : `${homes.length} homes for rent`}</p>
        )}
      </header>
      {homes.length ? (
        <Homes landlord={landlord} homes={homes} today={new Date().toISOString().slice(0, 10)} />
      ) : (
        <EmptyState headingLevel={2} title="Nothing for rent right now" />
      )}
    </Frame>
  );
}
