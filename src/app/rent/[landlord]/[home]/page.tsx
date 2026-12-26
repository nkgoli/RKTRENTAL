import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { Frame } from '@/components/rent/Frame';
import { Gallery } from '@/components/rent/Gallery';
import { Homes, priceOf } from '@/components/rent/Homes';
import styles from '@/components/rent/rent.module.css';
import { Icon } from '@/components/shell/Icons';
import { applyMode } from '@/lib/listings/apply';
import { listingHref, photoHref, termsOf, type Offered } from '@/lib/listings/core';
import { openHomes, type Landlord } from '@/lib/listings/offered';
import { originOf } from '@/lib/mail/origin';
import { callTo } from '@/lib/phone';
import { HIDDEN, homeAt, type HomeParams } from './found';

export const dynamic = 'force-dynamic';

const mapOf = (address: string) =>
  `https://www.google.com/maps/search/?${new URLSearchParams({ api: '1', query: address })}`;

export async function generateMetadata({ params }: HomeParams): Promise<Metadata> {
  const { landlord: slug, home: place } = await params;
  const { landlord, home } = await homeAt(slug, place);
  if (!home) return { title: `No longer available | ${landlord.name}`, robots: HIDDEN };
  const { title, size, place: city, rentCents, photos } = home;
  const [cover] = photos;
  const description = [rentCents && `${priceOf(rentCents)} a month`, size, city]
    .filter(Boolean)
    .join(' · ');
  const base = process.env.ROCKETRENTAL_APP_URL || originOf(await headers());
  return {
    title: `${title} | ${landlord.name}`,
    description,
    metadataBase: base ? new URL(base) : undefined,
    openGraph: {
      title,
      description,
      siteName: landlord.name,
      url: listingHref(slug, place),
      images: cover && [
        {
          url: photoHref(slug, place, cover.id, 'large'),
          width: cover.width,
          height: cover.height,
        },
      ],
    },
  };
}

/** A home that is offered, for everybody who has its address. */
export default async function HomePage({ params }: HomeParams) {
  const { landlord: slug, home: at } = await params;
  const found = await homeAt(slug, at);
  const today = new Date().toISOString().slice(0, 10);
  if (!found.home) {
    const others = (await openHomes(slug))?.homes ?? [];
    return <Gone landlord={found.landlord} homes={others} today={today} />;
  }
  const { landlord, home, listing } = found;
  const { title, place, size, rentCents, features, text, phone, photos } = home;
  const href = listingHref(slug, at);
  const applies = (await applyMode(listing.organizationId)) !== 'off';
  return (
    <Frame landlord={landlord}>
      {photos.length > 0 && <Gallery landlord={slug} home={at} photos={photos} />}
      <div className={styles.body}>
        <div className={styles.about}>
          <h1>{title}</h1>
          {place && (
            <p className={styles.place}>
              {place} ·{' '}
              <a href={mapOf(`${title}, ${place}`)} target="_blank" rel="noopener noreferrer">
                Map
              </a>
            </p>
          )}
          {size && <p className={styles.size}>{size}</p>}
          <dl className={styles.terms}>
            {termsOf(home, today).map(({ label, value }) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>
          {text && <p className={styles.text}>{text}</p>}
          {features.length > 0 && (
            <ul className={styles.features}>
              {features.map((feature) => (
                <li key={feature}>{feature}</li>
              ))}
            </ul>
          )}
        </div>
        <aside className={styles.card} aria-label="Price">
          <p className={styles.price}>
            <b>{priceOf(rentCents)}</b>
            {rentCents > 0 && <span>a month</span>}
          </p>
          <div className={styles.acts}>
            {applies && (
              <a className="btn btn-primary" href={`${href}/apply`}>
                Apply
              </a>
            )}
            <a className={`btn btn-${applies ? 'secondary' : 'primary'}`} href={`${href}/ask`}>
              <span>
                Ask<span className={styles.far}> a question</span>
              </span>
            </a>
            {phone && (
              <a
                className={`btn btn-secondary ${styles.phone}`}
                href={callTo(phone)}
                aria-label={`Call ${phone}`}
              >
                <Icon name="phone" size={20} />
                <span className={styles.far}>{phone}</span>
              </a>
            )}
          </div>
        </aside>
      </div>
    </Frame>
  );
}

/** Somebody else has it now. The landlord may have others. */
function Gone({ landlord, homes, today }: { landlord: Landlord; homes: Offered[]; today: string }) {
  return (
    <Frame landlord={landlord}>
      <header className={styles.heading}>
        <h1>This home is no longer available</h1>
      </header>
      {homes.length > 0 && (
        <>
          <h2 className={styles.others}>Other homes</h2>
          <Homes landlord={landlord} homes={homes} today={today} />
        </>
      )}
    </Frame>
  );
}
