import type { ReactNode } from 'react';
import { EmptyState } from '@/components/RouteStates';
import { PageHeader } from '@/components/shell/PageHeader';
import { Card, CardHeader, Table } from '@/components/ui';
import { Restore } from '@/components/workspace/PlaceActions';
import { requireManagerRole } from '@/lib/auth/access';
import { propertiesDb } from '@/lib/properties/data';
import { addressLine, unitName } from '@/lib/properties/format';
import styles from '../properties.module.css';

/** What was put away. Each still opens, and can be brought back. */
export default async function ArchivedPage() {
  const { organizationId } = await requireManagerRole();
  const data = propertiesDb(organizationId);
  const [{ properties }, units] = await Promise.all([
    data.listProperties({ filter: 'archived' }),
    data.listArchivedUnits(),
  ]);
  return (
    <>
      <PageHeader title="Archived" />
      {/* Keeps the focus when a row goes. */}
      <div className={styles.archived} data-archived tabIndex={-1}>
        {properties.length > 0 && (
          <List title="Buildings" columns={['Building', 'Address', 'Homes']}>
            {properties.map((property) => (
              <tr key={property.id}>
                <th scope="row" data-cell="title">
                  <a href={`/properties/${property.id}`}>{property.name}</a>
                </th>
                <td data-cell="meta">{addressLine(property)}</td>
                <td data-cell="hide">{property.unitCount}</td>
                <td data-cell="status" className="end">
                  <Restore
                    place={{ propertyId: property.id }}
                    noun="property"
                    name={property.name}
                  />
                </td>
              </tr>
            ))}
          </List>
        )}
        {units.length > 0 && (
          <List title="Units" columns={['Unit', 'Building']}>
            {units.map(({ id, number, property }) => (
              <tr key={id}>
                <th scope="row" data-cell="title">
                  <a href={`/properties/${property.id}?unit=${id}`}>{unitName(number)}</a>
                </th>
                <td data-cell="meta">{property.name}</td>
                <td data-cell="status" className="end">
                  <Restore
                    place={{ unitId: id }}
                    noun="unit"
                    name={`${unitName(number)}, ${property.name}`}
                  />
                </td>
              </tr>
            ))}
          </List>
        )}
        {!properties.length && !units.length && (
          <EmptyState title="Nothing archived" action="Homes" href="/properties" />
        )}
      </div>
    </>
  );
}

function List({
  title,
  columns,
  children,
}: {
  title: string;
  columns: string[];
  children: ReactNode;
}) {
  return (
    <Card flush>
      <CardHeader title={title} />
      <Table mobile="cards" aria-label={`Archived ${title.toLowerCase()}`}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col">
                {column}
              </th>
            ))}
            <th scope="col" className="end">
              <span className="sr-only">Restore</span>
            </th>
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </Table>
    </Card>
  );
}
