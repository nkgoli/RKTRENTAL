import { randomUUID } from 'node:crypto';
import { PageHeader } from '@/components/shell/PageHeader';
import { notFound } from 'next/navigation';
import { requireArea } from '@/lib/auth/access';
import { db } from '@/lib/db/client';
import { invitationLinkConfigurationError } from '@/lib/applications/link-config';
import { InvitePerson } from '@/components/applications/InvitePerson';

const living = { status: { not: 'ARCHIVED' } } as const;

export default async function SendApplicationPage({
  searchParams,
}: {
  searchParams: Promise<{ propertyId?: string; unitId?: string }>;
}) {
  const [session, query] = await Promise.all([requireArea('LEASING'), searchParams]);
  const properties = await db.property.findMany({
    where: {
      ...{ organizationId: session.organizationId, archivedAt: null },
      units: { some: living },
    },
    select: {
      id: true,
      name: true,
      units: {
        where: living,
        select: { id: true, number: true, isImplicit: true },
        orderBy: { number: 'asc' },
      },
    },
    orderBy: { name: 'asc' },
  });
  const selected = query.propertyId
    ? properties.find((p) => p.id === query.propertyId)
    : query.unitId
      ? properties.find((p) => p.units.some((u) => u.id === query.unitId))
      : undefined;
  if (
    (query.propertyId && !selected) ||
    (query.unitId && !selected?.units.some((u) => u.id === query.unitId))
  )
    notFound();
  const backHref = `/applications${selected ? `?${new URLSearchParams({ propertyId: selected.id, ...(query.unitId ? { unitId: query.unitId } : {}) })}` : ''}`;
  return (
    <>
      <PageHeader title="Invite to apply" back={{ href: backHref, label: 'Applications' }} />
      <InvitePerson
        buildings={properties}
        building={selected?.id}
        unit={query.unitId ?? (selected?.units.length === 1 ? selected.units[0].id : undefined)}
        requestKey={randomUUID()}
        unavailable={invitationLinkConfigurationError()}
        back={backHref}
      />
    </>
  );
}
