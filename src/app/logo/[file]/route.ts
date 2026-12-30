import { logoFile } from '@/lib/company/store';

export const runtime = 'nodejs';

/** GET /logo/:id.png — for everybody, because it stands on emails. */
export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const [, id] = /^([a-z0-9]+)\.png$/i.exec((await params).file) ?? [];
  const picture = id ? await logoFile(id) : null;
  if (!picture) return new Response('Not found', { status: 404 });
  return new Response(Buffer.from(picture), {
    headers: {
      'content-type': 'image/png',
      'content-length': String(picture.byteLength),
      // The app asks for the newest one by its `v`. An email shows that one a day later.
      'cache-control': 'public, max-age=86400',
      'x-content-type-options': 'nosniff',
    },
  });
}
