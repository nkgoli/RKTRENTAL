import { EmptyState } from '@/components/RouteStates';
import { TaxView } from '@/components/taxes/TaxView';
import { requireManagerRole } from '@/lib/auth/access';
import { loadTaxes } from '@/lib/taxes/load';

export default async function TaxesPage() {
  const { organizationId } = await requireManagerRole();
  const taxes = await loadTaxes(organizationId);
  if (!taxes.books.length)
    return (
      <EmptyState
        headingLevel={1}
        title="No homes yet"
        action="Add a home"
        href="/properties/new"
        variant="primary"
      />
    );
  return <TaxView taxes={taxes} />;
}
