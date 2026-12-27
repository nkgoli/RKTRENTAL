import { notFound, redirect } from 'next/navigation';
import { SigningPage } from '@/components/lease-signing/SigningPage';
import { ToastProvider } from '@/components/ui';
import { onTeam } from '@/lib/auth/areas';
import { accountsFor } from '@/lib/auth/choose';
import { accountsOf } from '@/lib/auth/logins';
import { buildLeaseAccessWhere, choosePath } from '@/lib/auth/policy';
import { getSession } from '@/lib/auth/server-session';
import { db } from '@/lib/db/client';
import { readSigningAgreement } from '@/lib/esign/service';
import { EsignError } from '@/lib/esign/types';
import { dateInput } from '@/lib/leases/core';
import { unitLabel } from '@/lib/properties/format';
import { rulesOf } from '@/lib/rules/counts';

export const dynamic = 'force-dynamic';

export default async function SignLeasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const page = `/sign/leases/${id}`;
  const session = await getSession();
  if (!session) redirect(`/sign-in?next=${encodeURIComponent(page)}`);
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
            property: { select: { name: true } },
          },
        },
      },
    }));
  if (!lease) {
    // It may have been sent to another of their accounts.
    if (session.several && (await accountsFor(await accountsOf(session), page)).length)
      redirect(choosePath(page));
    notFound();
  }
  const now = new Date();
  const [{ view, problem }, rules] = await Promise.all([
    readSigningAgreement(session, id).then(
      (agreement) => ({ view: agreement, problem: null }),
      (error: unknown) => {
        if (error instanceof EsignError) return { view: null, problem: error.message };
        throw error;
      },
    ),
    rulesOf(db, session.organizationId, id, now),
  ]);
  return (
    <ToastProvider>
      <SigningPage
        leaseId={id}
        place={unitLabel(lease.unit.property, lease.unit)}
        back={
          onTeam(session)
            ? { href: `/leases/${id}?tab=agreement`, label: 'Back to lease' }
            : { href: '/sign', label: 'Back to leases' }
        }
        initial={view}
        problem={problem}
        rules={rules}
        today={dateInput(now)}
      />
    </ToastProvider>
  );
}
