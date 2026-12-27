import { getSession } from '@/lib/auth/server-session';
import type { AuthSession } from '@/lib/auth/session';
import type { FileChange } from './change';
import type { FileActor, FileTarget, FileTargetKind, StoredDocument } from './types';
import { StorageError } from './types';
import { documentAgreementMetadata } from '@/lib/documents/library';

export function actorFromSession(s: AuthSession): FileActor {
  return {
    subjectId: s.subjectId,
    organizationId: s.organizationId,
    role: s.role,
    areas: s.areas,
    tenantId: s.tenantId,
  };
}
export async function requireActor(): Promise<FileActor | Response> {
  const session = await getSession();
  if (!session) return Response.json({ error: 'Unauthorized' }, { status: 401 });
  return actorFromSession(session);
}
const TARGETS: FileTargetKind[] = ['lease', 'property', 'unit', 'expense', 'deduction'];

export function parseTarget(params: URLSearchParams): FileTarget | Response {
  const kind = params.get('targetType') ?? params.get('kind');
  const id = params.get('targetId') ?? params.get('id');
  if (!kind || !id || !TARGETS.includes(kind as FileTargetKind))
    return Response.json(
      { error: `Query requires targetType=${TARGETS.join('|')} and targetId` },
      { status: 400 },
    );
  return { kind: kind as FileTargetKind, id };
}
export function parseJsonTarget(body: Record<string, unknown>): FileTarget | Response {
  const nested = body.target as { kind?: unknown; type?: unknown; id?: unknown } | undefined;
  const kind = body.targetType ?? body.targetKind ?? nested?.kind ?? nested?.type;
  const id = body.targetId ?? nested?.id;
  if (!TARGETS.includes(kind as FileTargetKind) || typeof id !== 'string' || !id)
    return Response.json(
      { error: `targetType (${TARGETS.join('|')}) and targetId are required` },
      { status: 400 },
    );
  return { kind: kind as FileTargetKind, id };
}
/** What somebody changes about a file. What isn't sent stays. */
export function parseJsonChange(body: unknown): FileChange | Response {
  const sent = (body ?? {}) as Record<string, unknown>;
  const change: Record<string, unknown> = {};
  for (const [field, type] of [
    ['name', 'string'],
    ['kind', 'string'],
    ['caption', 'string'],
    ['leftOut', 'boolean'],
  ] as const) {
    if (sent[field] === undefined) continue;
    if (typeof sent[field] !== type)
      return Response.json({ error: `${field} must be a ${type}` }, { status: 400 });
    change[field] = sent[field];
  }
  if (sent.targetType === undefined && sent.targetId === undefined) return change;
  const target = parseJsonTarget(sent);
  return target instanceof Response ? target : { ...change, target };
}
export function targetFromForm(form: FormData): FileTarget | Response {
  const p = new URLSearchParams();
  for (const k of ['targetType', 'targetId']) {
    const v = form.get(k);
    if (typeof v === 'string') p.set(k, v);
  }
  // Also accept leaseId/propertyId/unitId form fields.
  if (!p.get('targetType')) {
    for (const [field, kind] of [
      ['leaseId', 'lease'],
      ['propertyId', 'property'],
      ['unitId', 'unit'],
    ] as const) {
      const v = form.get(field);
      if (typeof v === 'string' && v) {
        p.set('targetType', kind);
        p.set('targetId', v);
        break;
      }
    }
  }
  return parseTarget(p);
}
export function errorResponse(e: unknown): Response {
  if (e instanceof StorageError)
    return Response.json({ error: e.message, code: e.code, field: e.field }, { status: e.status });
  console.error(e);
  return Response.json({ error: 'Internal server error' }, { status: 500 });
}
export function publicDocument(d: StoredDocument) {
  return {
    id: d.id,
    organizationId: d.organizationId,
    leaseId: d.leaseId,
    propertyId: d.propertyId,
    unitId: d.unitId,
    expenseId: d.expenseId ?? null,
    kind: d.kind,
    name: d.name,
    sizeBytes: d.sizeBytes,
    mimeType: d.mimeType,
    caption: d.caption ?? null,
    leftOut: Boolean(d.leftOutAt),
    isCover: d.isCover ?? false,
    sortOrder: d.sortOrder ?? null,
    createdAt: d.createdAt.toISOString(),
    agreements: documentAgreementMetadata(d),
    previewUrl: `/api/files/${d.id}/preview`,
    downloadUrl: `/api/files/${d.id}/download`,
  };
}
export function fileResponse(
  body: Uint8Array,
  d: Pick<StoredDocument, 'name' | 'mimeType'>,
  disposition: 'inline' | 'attachment',
): Response {
  const encoded = encodeURIComponent(d.name);
  const inlineSafe = ['application/pdf', 'image/jpeg', 'image/png'].includes(d.mimeType);
  const effectiveDisposition = disposition === 'inline' && inlineSafe ? 'inline' : 'attachment';
  return new Response(Buffer.from(body), {
    headers: {
      'content-type': d.mimeType,
      'content-length': String(body.byteLength),
      'content-disposition': `${effectiveDisposition}; filename*=UTF-8''${encoded}`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
