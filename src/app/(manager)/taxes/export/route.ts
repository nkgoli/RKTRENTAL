import { Readable } from 'node:stream';
import { requireManagerRole } from '@/lib/auth/access';
import { yearFrom } from '@/lib/taxes/core';
import { taxFiles } from '@/lib/taxes/download';
import { loadTaxes } from '@/lib/taxes/load';
import { zip } from '@/lib/zip';

export const dynamic = 'force-dynamic';

/** The year for the tax return as one file. */
export async function GET(request: Request) {
  const { organizationId } = await requireManagerRole();
  const taxes = await loadTaxes(organizationId);
  const year = yearFrom(new URL(request.url).searchParams.get('year') ?? '', taxes);
  const file = Readable.from(zip(taxFiles(organizationId, taxes, year)));
  return new Response(Readable.toWeb(file) as ReadableStream, {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="Taxes ${year}.zip"`,
      'cache-control': 'private, no-store',
    },
  });
}
