import { PageHeader } from '@/components/shell/PageHeader';
import { EmptyState } from '@/components/RouteStates';
import { Card, Table, TableHead } from '@/components/ui';
import { requireManagerRole } from '@/lib/auth/access';
import { propertiesDb } from '@/lib/properties/data';
import { addressLine } from '@/lib/properties/format';

/** Buildings that were put away. Each still opens, and can be brought back there. */
export default async function ArchivedPage() {
  const { organizationId } = await requireManagerRole();
  const { properties } = await propertiesDb(organizationId).listProperties({ filter: 'archived' });
  return (
    <>
      <PageHeader title="Archived" />
      {properties.length ? (
        <Card flush>
          <Table aria-label="Archived buildings">
            <TableHead columns={['Building', 'Address', 'Homes']} />
            <tbody>
              {properties.map((property) => (
                <tr key={property.id}>
                  <td>
                    <a href={`/properties/${property.id}`}>{property.name}</a>
                  </td>
                  <td>{addressLine(property)}</td>
                  <td>{property.unitCount}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      ) : (
        <EmptyState title="Nothing archived" action="Homes" href="/properties" />
      )}
    </>
  );
}
