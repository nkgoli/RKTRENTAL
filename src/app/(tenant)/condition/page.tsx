import { notFound } from 'next/navigation';
import { Condition } from '@/components/condition/Condition';
import { requireTenantRole } from '@/lib/auth/access';
import { atFrom } from '@/lib/condition/core';
import { loadCondition } from '@/lib/condition/load';
import { personOf } from '@/lib/condition/store';

export const dynamic = 'force-dynamic';

/** What their home was like as they moved in, and as they left. */
export default async function TenantConditionPage({
  searchParams,
}: {
  searchParams: Promise<{ lease?: string; at?: string }>;
}) {
  const person = personOf(await requireTenantRole());
  const { lease, at } = await searchParams;
  const view = person && lease ? await loadCondition(person, lease, atFrom(at) ?? 'MOVE_IN') : null;
  if (!view) notFound();
  return (
    <Condition
      key={view.at}
      view={view}
      path={`/condition?lease=${encodeURIComponent(view.leaseId)}&`}
    />
  );
}
