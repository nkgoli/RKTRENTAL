import { notFound } from 'next/navigation';
import { Condition } from '@/components/condition/Condition';
import { PageHeader } from '@/components/shell/PageHeader';
import { requireManagerRole } from '@/lib/auth/access';
import { AT_NAME, atFrom } from '@/lib/condition/core';
import { loadCondition } from '@/lib/condition/load';
import { personOf } from '@/lib/condition/store';

export const dynamic = 'force-dynamic';

/** What a home was like as its tenants moved in, and as they left. */
export default async function LeaseConditionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ at?: string }>;
}) {
  const session = await requireManagerRole();
  const [{ id }, query] = await Promise.all([params, searchParams]);
  const at = atFrom(query.at) ?? 'MOVE_IN';
  const view = await loadCondition(personOf(session)!, id, at);
  if (!view) notFound();
  return (
    <>
      <PageHeader
        title={`${view.home} · ${AT_NAME[at]}`}
        meta={view.tenants.join(', ')}
        back={{ href: `/leases/${id}`, label: 'Lease' }}
        actions={[]}
      />
      <Condition key={at} view={view} path={`/leases/${id}/condition?`} />
    </>
  );
}
