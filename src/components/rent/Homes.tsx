import { usd } from '@/lib/homes/look';
import type { Cents } from '@/lib/ledger/core';
import { freeText, listingHref, photoHref, type Offered } from '@/lib/listings/core';
import type { Landlord } from '@/lib/listings/offered';
import { Icon } from '../shell/Icons';
import styles from './rent.module.css';

export const priceOf = (rentCents: Cents) => (rentCents ? usd(rentCents) : 'Price on request');

/** When somebody can move in. Green, once that is now. */
function When({ freeOn, today }: Pick<Offered, 'freeOn'> & { today: string }) {
  const from = freeText(freeOn, today);
  return (
    <span className={styles.when} data-mark={from === 'Now' ? 'paid' : undefined}>
      {from === 'Now' ? 'Available now' : `Available ${from}`}
    </span>
  );
}

/** Homes that are free, beside each other. */
export function Homes({
  landlord,
  homes,
  today,
}: {
  landlord: Landlord;
  homes: Offered[];
  today: string;
}) {
  return (
    <ul className={styles.homes}>
      {homes.map(({ slug, title, place, size, rentCents, freeOn, photos: [photo] }) => (
        <li key={slug}>
          <a className={styles.home} href={listingHref(landlord.slug, slug)}>
            <span className={styles.cover}>
              {photo ? (
                /* eslint-disable-next-line @next/next/no-img-element */
                <img src={photoHref(landlord.slug, slug, photo.id, 'small')} alt="" />
              ) : (
                <Icon name="home" size={56} weight={1.4} />
              )}
              <When freeOn={freeOn} today={today} />
            </span>
            <span>
              <b>
                {priceOf(rentCents)} {rentCents > 0 && <small>a month</small>}
              </b>
              <span className={styles.title}>{title}</span>
              <span className={styles.mute}>{size || place}</span>
            </span>
          </a>
        </li>
      ))}
    </ul>
  );
}
