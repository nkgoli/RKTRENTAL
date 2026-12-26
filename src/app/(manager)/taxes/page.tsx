import { NoHomes } from '@/components/homes/NoHomes';
import { TaxView } from '@/components/taxes/TaxView';
import { requireArea } from '@/lib/auth/access';
import { loadTaxes } from '@/lib/taxes/load';

export default async function TaxesPage() {
  const session = await requireArea('MONEY');
  const taxes = await loadTaxes(session.organizationId);
  if (!taxes.books.length) return <NoHomes who={session} />;
  return <TaxView taxes={taxes} />;
}
