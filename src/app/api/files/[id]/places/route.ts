import { errorResponse, requireActor } from '@/lib/storage/http';
import { placesFor } from '@/lib/storage/places';
import { createPrismaFileService } from '@/lib/storage/service';

export const runtime = 'nodejs';

/** GET /api/files/:id/places: where the file can be put, for somebody who may move it. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const actor = await requireActor();
    if (actor instanceof Response) return actor;
    const { id } = await params;
    const file = await (await createPrismaFileService()).getOwnDocument(actor, id);
    return Response.json({ groups: await placesFor(actor, file) });
  } catch (e) {
    return errorResponse(e);
  }
}
