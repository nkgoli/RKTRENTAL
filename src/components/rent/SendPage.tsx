import { applyAction, askAction } from '@/app/rent/actions';
import { listingHref, photoHref, type Offered } from '@/lib/listings/core';
import type { Landlord } from '@/lib/listings/offered';
import { AskForm } from './AskForm';
import { Frame } from './Frame';
import { priceOf } from './Homes';
import styles from './rent.module.css';

/** A form about a home, under what it is about. */
export function SendPage({
  about,
  landlord,
  home: { slug, title, rentCents, photos },
}: {
  about: 'application' | 'question';
  landlord: Landlord;
  home: Offered;
}) {
  const [cover] = photos;
  const back = listingHref(landlord.slug, slug);
  const action = about === 'question' ? askAction : applyAction;
  return (
    <Frame landlord={landlord}>
      <div className={styles.narrow}>
        <a className={styles.which} href={back}>
          {cover && (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img src={photoHref(landlord.slug, slug, cover.id, 'small')} alt="" />
          )}
          <span>
            <b>{title}</b>
            <span className={styles.mute}>
              {rentCents ? `${priceOf(rentCents)} a month` : priceOf(rentCents)}
            </span>
          </span>
        </a>
        <AskForm
          about={about}
          action={action.bind(null, landlord.slug, slug)}
          landlord={landlord.name}
          back={back}
        />
      </div>
    </Frame>
  );
}
