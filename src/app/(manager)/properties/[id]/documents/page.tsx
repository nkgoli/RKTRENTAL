import { redirect } from 'next/navigation';
import { requireArea } from '@/lib/auth/access';
import { documentsDestination, type WorkspaceSearch } from '../routing';

export default async function PropertyDocumentsPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<WorkspaceSearch>;
}) {
  const [, { id }, query] = await Promise.all([requireArea('LEASING'), params, searchParams]);
  redirect(documentsDestination(id, query));
}
