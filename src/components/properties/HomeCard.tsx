import { HomeArt, homeKind } from '../art/HomeArt';
import styles from './home-card.module.css';

/** The grid and the card, for the link or button that holds a `HomeCard`. */
export const homeCards = { grid: styles.grid, card: styles.card };

/** What a property looks like where one is picked: its drawing, name, address and units. */
export function HomeCard({
  property,
  detail,
}: {
  property: {
    id: string;
    name: string;
    street: string;
    city: string;
    state: string;
    postalCode: string;
    units: unknown[];
  };
  detail?: string;
}) {
  const count = property.units.length;
  return (
    <>
      <HomeArt seed={property.id} kind={homeKind(count)} />
      <strong>{property.name}</strong>
      <span>
        {property.street}, {property.city}, {property.state}
        {'\u00a0'}
        {property.postalCode}
      </span>
      {count > 0 && (
        <small>
          {count} {count === 1 ? 'unit' : 'units'}
          {detail && ` · ${detail}`}
        </small>
      )}
    </>
  );
}
