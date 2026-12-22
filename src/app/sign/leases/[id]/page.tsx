import { notFound, redirect } from 'next/navigation';
import { homeKind } from '@/components/art/HomeArt';
import { SigningPage } from '@/components/lease-signing/SigningPage';
import { ToastProvider } from '@/components/ui';
import { buildLeaseAccessWhere } from '@/lib/auth/policy';
import { getSession } from '@/lib/auth/server-session';
import { db } from '@/lib/db/client';
import { readSigningAgreement } from '@/lib/esign/service';
import { EsignError } from '@/lib/esign/types';
import { unitLabel } from '@/lib/properties/format';

export const dynamic = 'force-dynamic';

export default async function SignLeasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await getSession();
  if (!session) redirect(`/sign-in?next=${encodeURIComponent(`/sign/leases/${id}`)}`);
  const where = buildLeaseAccessWhere(session, id);
  const lease =
    where &&
    (await db.lease.findFirst({
      where,
      select: {
        unit: {
          select: {
            number: true,
            isImplicit: true,
            property: {
              select: {
                id: true,
                name: true,
                _count: { select: { units: { where: { status: { not: 'ARCHIVED' } } } } },
              },
            },
          },
        },
      },
    }));
  if (!lease) notFound();
  const { property } = lease.unit;
  const { view, problem } = await readSigningAgreement(session, id).then(
    (agreement) => ({ view: agreement, problem: null }),
    (error: unknown) => {
      if (error instanceof EsignError) return { view: null, problem: error.message };
      throw error;
    },
  );
  return (
    <ToastProvider>
      <SigningPage
        leaseId={id}
        place={unitLabel(property, lease.unit)}
        home={{ seed: property.id, kind: homeKind(property._count.units) }}
        back={
          session.role === 'MANAGER'
            ? { href: `/leases/${id}?tab=agreement`, label: 'Back to lease' }
            : { href: '/sign', label: 'Back to leases' }
        }
        initial={view}
        problem={problem}
      />
    </ToastProvider>
  );
}
