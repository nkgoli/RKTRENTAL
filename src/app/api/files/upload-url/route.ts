import { createPrismaFileService } from '@/lib/storage/service';
import { errorResponse, parseJsonTarget, requireActor } from '@/lib/storage/http';
import type { DocumentKindValue } from '@/lib/storage/types';

export const runtime = 'nodejs';
/**
 * POST /api/files/upload-url — begin a signed direct upload (S3/MinIO).
 * JSON: { fileName, mimeType, sizeBytes, targetType, targetId, kind? }
 * Returns { uploadUrl, storageKey }; after PUT the client must complete the upload.
 * With the local driver this returns 501 and clients should POST /api/files.
 */
export async function POST(request: Request) {
  try {
    const actor = await requireActor();
    if (actor instanceof Response) return actor;
    const b = (await request.json()) as Record<string, unknown>;
    const target = parseJsonTarget(b);
    if (target instanceof Response) return target;
    const result = await (
      await createPrismaFileService()
    ).createSignedUpload(actor, {
      target,
      fileName: String(b.fileName ?? ''),
      mimeType: String(b.mimeType ?? ''),
      sizeBytes: Number(b.sizeBytes),
      kind: typeof b.kind === 'string' ? (b.kind as DocumentKindValue) : undefined,
    });
    return Response.json(result);
  } catch (e) {
    return errorResponse(e);
  }
}
