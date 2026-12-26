import { notFound } from 'next/navigation';
import { Deposit } from '@/components/deposit/Deposit';
import { PageHeader } from '@/components/shell/PageHeader';
import { requireArea } from '@/lib/auth/access';
import { personOf } from '@/lib/condition/store';
import { loadDeposit } from '@/lib/deposits/load';
import { sessionChannel } from '@/lib/mail/channel';

export const dynamic = 'force-dynamic';

/** What becomes of the deposit once its tenants have left. */
export default async function LeaseDepositPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireArea('MONEY');
  const [{ id }, channel] = await Promise.all([params, sessionChannel(session)]);
  const view = await loadDeposit(personOf(session, ['MONEY'])!, id, {
    email: channel.mode !== 'off',
  });
  if (!view) notFound();
  const { home, tenants } = view.statement;
  return (
    <>
      <PageHeader
        title={`${home} · Deposit`}
        meta={tenants.join(', ')}
        back={{ href: `/leases/${id}`, label: 'Lease' }}
        actions={[]}
      />
      <Deposit view={view} />
    </>
  );
}
