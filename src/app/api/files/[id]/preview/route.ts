import { webPictures } from '@/lib/storage/pictures';
import { createPrismaFileService } from '@/lib/storage/service';
import { errorResponse, fileResponse, requireActor } from '@/lib/storage/http';

export const runtime = 'nodejs';

/** Wide enough for one of many beside each other, on any screen. */
const SMALL = 320;

/**
 * GET /api/files/:id/preview — inline preview (PDF/images render in-browser). With `?small`, a photo
 * comes in the size it has in a list.
 */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor();
    if (actor instanceof Response) return actor;
    const { document, body, signedUrl } = await (
      await createPrismaFileService()
    ).download(actor, (await params).id);
    if (signedUrl) return Response.redirect(signedUrl, 302);
    if (new URL(request.url).searchParams.has('small') && document.kind === 'PHOTO') {
      const [small] = (await webPictures(body, [SMALL])) ?? [];
      if (small) return fileResponse(small.body, { ...document, mimeType: 'image/jpeg' }, 'inline');
    }
    return fileResponse(body, document, 'inline');
  } catch (e) {
    return errorResponse(e);
  }
}
