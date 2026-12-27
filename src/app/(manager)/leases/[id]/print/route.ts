import { notFound } from 'next/navigation';
import { requireArea } from '@/lib/auth/access';
import { buildLeaseToSign } from '@/lib/esign/pdf';
import { loadLeaseDraft } from '@/lib/lease-create/drafts';
import { leasesDb } from '@/lib/leases/queries';
import { fileResponse } from '@/lib/storage/http';
import { latestSentCopy, leasePaper, leaseWriting, printedLease, whoSigns } from '../agreement';

/** The lease as it reads now, to print and sign by hand. A draft has room for what is missing. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { organizationId } = await requireArea('LEASING');
  const lease = await leasesDb(organizationId).detail((await params).id);
  if (!lease) notFound();
  const [sent, writing, draft] = await Promise.all([
    latestSentCopy(organizationId, lease.id),
    leaseWriting(lease),
    lease.status === 'DRAFT'
      ? loadLeaseDraft(organizationId, lease.id).then((open) => open?.draft ?? null)
      : null,
  ]);
  const paper = leasePaper(lease, sent, writing, draft);
  if (!paper) notFound();
  const names = lease.tenants.map(({ tenant }) => tenant.name).join(', ');
  const body = await buildLeaseToSign(
    printedLease(paper, lease),
    whoSigns(paper, lease, sent),
    new Date(),
  );
  return fileResponse(
    body,
    { name: `${names ? `Lease ${names}` : 'Lease'}.pdf`, mimeType: 'application/pdf' },
    'inline',
  );
}
