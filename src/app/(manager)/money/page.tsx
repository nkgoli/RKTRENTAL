import { MoneyView } from '@/components/money/MoneyView';
import { NoHomes } from '@/components/homes/NoHomes';
import { requireArea } from '@/lib/auth/access';
import { loadMoney } from '@/lib/money/load';

export default async function MoneyPage() {
  const session = await requireArea('MONEY');
  const money = await loadMoney(session.organizationId);
  if (!money.books.length) return <NoHomes who={session} />;
  return <MoneyView money={money} />;
}
