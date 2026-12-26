import { RoiWorkspace } from '@/components/analysis/RoiWorkspace';
import { analysisService } from '@/lib/analysis/service';
import { requireArea } from '@/lib/auth/access';
import { db } from '@/lib/db/client';

export const dynamic = 'force-dynamic';

export default async function RoiAnalysisPage({
  searchParams,
}: {
  searchParams: Promise<{ property?: string }>;
}) {
  const [session, { property }] = await Promise.all([requireArea('MONEY'), searchParams]);
  const selection = await analysisService(session, db).selection();
  return <RoiWorkspace selection={selection} initialPropertyId={property} />;
}
