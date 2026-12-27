import { notFound } from 'next/navigation';
import { requireArea } from '@/lib/auth/access';
import { ruleNotice } from '@/lib/rules/notice';
import { getStorage } from '@/lib/storage/config';
import { fileResponse } from '@/lib/storage/http';

/** A house rule as a notice, to hand over or to put up. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { organizationId } = await requireArea('LEASING');
  const notice = await ruleNotice(organizationId, (await params).id, { storage: getStorage() });
  if (!notice) notFound();
  return fileResponse(notice.body, { name: notice.name, mimeType: 'application/pdf' }, 'inline');
}
