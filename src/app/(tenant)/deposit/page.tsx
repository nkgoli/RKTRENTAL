import { notFound } from 'next/navigation';
import { TenantDeposit } from '@/components/deposit/TenantDeposit';
import { requireTenantRole } from '@/lib/auth/access';
import { personOf } from '@/lib/condition/store';
import { loadTenantDeposit } from '@/lib/deposits/load';

export const dynamic = 'force-dynamic';

/** Where their deposit should go, and later what became of it. */
export default async function TenantDepositPage({
  searchParams,
}: {
  searchParams: Promise<{ lease?: string }>;
}) {
  const person = personOf(await requireTenantRole());
  const { lease } = await searchParams;
  const view = person && lease ? await loadTenantDeposit(person, lease) : null;
  if (!view) notFound();
  return <TenantDeposit view={view} />;
}
