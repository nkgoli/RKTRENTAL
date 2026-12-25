import { Dots } from '../ui/Dots';
import styles from './property-row.module.css';

/** The list and the row, for the link or button that holds a `PropertyRow`. */
export const propertyRows = { list: styles.list, row: styles.row };

/** A property where one is picked: its name, address and homes. */
export function PropertyRow({
  property,
  detail,
}: {
  property: {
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
      <strong>{property.name}</strong>
      <span>
        {property.name !== property.street && `${property.street}, `}
        {property.city}, {property.state}
        {'\u00a0'}
        {property.postalCode}
      </span>
      {count > 0 && (
        <small>
          <Dots
            items={[`${count} ${count === 1 ? 'home' : 'homes'}`, ...(detail ? [detail] : [])]}
          />
        </small>
      )}
    </>
  );
}
