import { MoneyView } from '@/components/money/MoneyView';
import { EmptyState } from '@/components/RouteStates';
import { requireManagerRole } from '@/lib/auth/access';
import { loadMoney } from '@/lib/money/load';

export default async function MoneyPage() {
  const { organizationId } = await requireManagerRole();
  const money = await loadMoney(organizationId);
  if (!money.books.length)
    return (
      <EmptyState
        headingLevel={1}
        title="No homes yet"
        action="Add a home"
        href="/properties/new"
        variant="primary"
      />
    );
  return <MoneyView money={money} />;
}
