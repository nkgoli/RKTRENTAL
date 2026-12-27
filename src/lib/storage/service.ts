import { createHash, randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '@prisma/client';
import { may } from '@/lib/auth/areas';
import type { FileAccess } from './access';
import { assertDocumentAccess, assertTargetAccess, hiddenFrom } from './access';
import type {
  DocumentKindValue,
  FileActor,
  FileTarget,
  NewDocument,
  StorageAdapter,
  StoredDocument,
} from './types';
import { forbiddenError, notFoundError, StorageError, validationError } from './types';
import { removeStored } from './remove';
import { sanitizeFileName, validateUpload, validateUploadMeta } from './validation';
import {
  assertPhotoWithinLimit,
  photoLimitForTarget,
  type PhotoLimitEnv,
  type PhotoUsage,
} from './photo-limits';

export interface DocumentRepository {
  create(input: NewDocument): Promise<StoredDocument>;
  listByTarget(orgId: string, target: FileTarget): Promise<StoredDocument[]>;
  findById(orgId: string, id: string): Promise<StoredDocument | null>;
  /** Whatever stands for a stored object, also what lists leave out. */
  findByStorageKey(orgId: string, storageKey: string): Promise<StoredDocument | null>;
  delete(id: string): Promise<void>;
  deleteWithStorage?(document: StoredDocument, removeBytes: () => Promise<void>): Promise<void>;
  /** Optional fast photo count; falls back to listByTarget when omitted. */
  countPhotos?(orgId: string, target: FileTarget): Promise<number>;
  /**
   * Optional atomic count-and-create for PHOTO documents. Implementations must
   * count existing PHOTO rows and insert in one transaction (holding a lock on
   * the target) and throw the photo-limit StorageError when full. FileService
   * falls back to its own per-target lock when this is not implemented.
   */
  createPhotoWithinLimit?(input: NewDocument, max: number): Promise<StoredDocument>;
  /** Optional single-row update used by photo ordering/cover fallbacks. */
  update?(
    id: string,
    patch: Partial<Pick<StoredDocument, 'sortOrder' | 'isCover'>>,
  ): Promise<StoredDocument>;
  /** Optional transactional reorder; must persist the given order for the target. */
  reorderPhotos?(
    orgId: string,
    target: FileTarget,
    orderedIds: string[],
  ): Promise<StoredDocument[]>;
  /** Optional transactional cover switch; must leave exactly one cover per target. */
  setCover?(orgId: string, target: FileTarget, documentId: string): Promise<StoredDocument[]>;
}

/** What holds the files of a kind of target. */
const HOLDS = {
  lease: 'leaseId',
  property: 'propertyId',
  unit: 'unitId',
  expense: 'expenseId',
  condition: 'conditionEntryId',
  deduction: 'depositDeductionId',
  message: 'messageId',
  rule: 'houseRuleId',
} as const satisfies Record<FileTarget['kind'], keyof StoredDocument>;

export function targetMatches(doc: StoredDocument, target: FileTarget): boolean {
  return doc[HOLDS[target.kind]] === target.id;
}

/** What a file is on. It is always on one thing. */
function targetOf(doc: StoredDocument): FileTarget {
  for (const kind of Object.keys(HOLDS) as FileTarget['kind'][]) {
    const id = doc[HOLDS[kind]];
    if (id) return { kind, id };
  }
  throw forbiddenError();
}

/** Photos attached to a repair belong to its maintenance request, not the workspace gallery. */
export async function listWorkspacePhotos(
  organizationId: string,
  target: FileTarget,
  client?: PrismaClient,
): Promise<{ id: string; name: string; kind: string; mimeType: string; sizeBytes: number; createdAt: Date; isCover: boolean; caption: string | null }[]> {
  if (target.kind !== 'property' && target.kind !== 'unit') return [];
  const db = client ?? (await import('@/lib/db/client')).db;
  const rows = await db.document.findMany({
    where: {
      organizationId,
      ...(target.kind === 'property' ? { propertyId: target.id } : { unitId: target.id }),
      kind: 'PHOTO',
      maintenancePhoto: { is: null },
    },
    orderBy: [
      { isCover: 'desc' },
      { sortOrder: { sort: 'asc', nulls: 'last' } },
      { createdAt: 'asc' },
    ],
  });
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    kind: row.kind,
    mimeType: row.mimeType,
    sizeBytes: Number(row.sizeBytes),
    createdAt: row.createdAt,
    isCover: row.isCover,
    caption: row.caption,
  }));
}

/** Cover first, then sortOrder ascending (nulls last), then creation order. */
export function comparePhotoOrder(a: StoredDocument, b: StoredDocument): number {
  if (a.kind !== 'PHOTO' || b.kind !== 'PHOTO') {
    if (a.kind === 'PHOTO') return -1;
    if (b.kind === 'PHOTO') return 1;
    return b.createdAt.getTime() - a.createdAt.getTime();
  }
  const cover = Number(b.isCover ?? false) - Number(a.isCover ?? false);
  if (cover !== 0) return cover;
  const ao = a.sortOrder ?? null;
  const bo = b.sortOrder ?? null;
  if (ao !== null && bo !== null && ao !== bo) return ao - bo;
  if (ao !== null && bo === null) return -1;
  if (ao === null && bo !== null) return 1;
  return a.createdAt.getTime() - b.createdAt.getTime();
}

export function sortPhotos<T extends StoredDocument>(docs: T[]): T[] {
  return [...docs].sort(comparePhotoOrder);
}

export type { PhotoUsage };
export interface UploadInput {
  target: FileTarget;
  fileName: string;
  mimeType: string;
  kind?: DocumentKindValue;
  body: Uint8Array;
}
export interface SignedUploadInput extends Omit<UploadInput, 'body'> {
  sizeBytes: number;
}
export interface CompleteSignedUploadInput extends SignedUploadInput {
  storageKey: string;
}
const KINDS: DocumentKindValue[] = [
  'LEASE',
  'ADDENDUM',
  'DISCLOSURE',
  'NOTICE',
  'INSPECTION',
  'ID',
  'PHOTO',
  'RECEIPT',
  'OTHER',
];
export const TENANT_UPLOAD_KINDS: readonly DocumentKindValue[] = [
  'NOTICE',
  'INSPECTION',
  'PHOTO',
  'OTHER',
];

/**
 * What is uploaded, if somebody like this may upload it there. A cost has receipts and nothing else, and
 * so has what a deposit paid for. Photos of a room and what comes with a message have ways of their own
 * (`condition/store.ts`, `messages/store.ts`).
 */
function kindFor(
  actor: FileActor,
  target: FileTarget,
  asked: DocumentKindValue | undefined,
): DocumentKindValue {
  const ofCost = target.kind === 'expense' || target.kind === 'deduction';
  const kind = asked ?? (ofCost ? 'RECEIPT' : 'OTHER');
  const elsewhere = ['condition', 'message', 'rule'].includes(target.kind);
  if (!KINDS.includes(kind) || (kind === 'RECEIPT') !== ofCost || elsewhere)
    throw new StorageError(`Unknown kind "${kind}"`, 'VALIDATION', 400);
  assertUploadAllowed(actor, kind);
  return kind;
}

function assertUploadAllowed(actor: FileActor, kind: DocumentKindValue): void {
  if (actor.role === 'OWNER') throw new StorageError('Owners have read-only access', 'FORBIDDEN', 403);
  // Whoever may add photos of a home need not be allowed to add its papers.
  if (actor.role === 'HELPER' && !['PHOTO', 'RECEIPT'].includes(kind) && !may(actor, 'LEASING'))
    throw forbiddenError();
  if (actor.role === 'TENANT' && !TENANT_UPLOAD_KINDS.includes(kind))
    throw new StorageError('Tenants cannot upload this document kind', 'FORBIDDEN', 403);
}

export class FileService {
  private photoLocks = new Map<string, Promise<void>>();

  constructor(
    private storage: StorageAdapter,
    private repo: DocumentRepository,
    private access: FileAccess,
    private env: PhotoLimitEnv = process.env,
    private beforeList?: (actor: FileActor, target: FileTarget) => Promise<void>,
  ) {}

  /** Serializes photo count-and-create per target within this process. */
  private async withPhotoLock<T>(orgId: string, target: FileTarget, fn: () => Promise<T>): Promise<T> {
    const key = `${orgId}:${target.kind}:${target.id}`;
    const previous = this.photoLocks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    const chained = previous.then(() => current);
    this.photoLocks.set(key, chained);
    await previous;
    try {
      return await fn();
    } finally {
      release();
      if (this.photoLocks.get(key) === chained) this.photoLocks.delete(key);
    }
  }

  private async countPhotos(orgId: string, target: FileTarget): Promise<number> {
    if (this.repo.countPhotos) return this.repo.countPhotos(orgId, target);
    const documents = await this.repo.listByTarget(orgId, target);
    return documents.filter((doc) => doc.kind === 'PHOTO').length;
  }

  /** Returns `{ used, max }` for PHOTO files on a target; `max` is null when unlimited. */
  async getPhotoUsage(actor: FileActor, target: FileTarget): Promise<PhotoUsage> {
    await assertTargetAccess(this.access, actor, target);
    const max = photoLimitForTarget(target, this.env);
    const used = await this.countPhotos(actor.organizationId, target);
    return { used, max };
  }

  /** Alias for getPhotoUsage. */
  async photoUsage(actor: FileActor, target: FileTarget): Promise<PhotoUsage> {
    return this.getPhotoUsage(actor, target);
  }

  private async assertPhotoCapacity(actor: FileActor, target: FileTarget): Promise<void> {
    const max = photoLimitForTarget(target, this.env);
    if (max === null) return;
    const used = await this.countPhotos(actor.organizationId, target);
    assertPhotoWithinLimit(target, used, max);
  }

  private async nextSortOrder(orgId: string, target: FileTarget): Promise<number> {
    const docs = await this.repo.listByTarget(orgId, target);
    const photos = docs.filter((d) => d.kind === 'PHOTO');
    const max = photos.reduce<number | null>(
      (acc, d) => (d.sortOrder != null && (acc === null || d.sortOrder > acc) ? d.sortOrder : acc),
      null,
    );
    return max !== null ? max + 1 : photos.length;
  }

  private async createDocument(
    actor: FileActor,
    target: FileTarget,
    kind: DocumentKindValue,
    input: NewDocument,
  ): Promise<StoredDocument> {
    if (kind !== 'PHOTO') return this.repo.create(input);
    const max = photoLimitForTarget(target, this.env);
    if (max !== null && this.repo.createPhotoWithinLimit)
      return this.repo.createPhotoWithinLimit(input, max);
    return this.withPhotoLock(actor.organizationId, target, async () => {
      if (max !== null) {
        const used = await this.countPhotos(actor.organizationId, target);
        assertPhotoWithinLimit(target, used, max);
      }
      const sortOrder = await this.nextSortOrder(actor.organizationId, target);
      return this.repo.create({ ...input, sortOrder });
    });
  }
  private keyFor(actor: FileActor, target: FileTarget, fileName: string): string {
    return [
      'org',
      actor.organizationId,
      target.kind,
      target.id,
      `${randomUUID()}-${sanitizeFileName(fileName)}`,
    ].join('/');
  }
  private targetFields(t: FileTarget) {
    return { leaseId: null, propertyId: null, unitId: null, [HOLDS[t.kind]]: t.id };
  }
  private assertSignedUploadKey(actor: FileActor, target: FileTarget, storageKey: string): void {
    const prefix = `org/${actor.organizationId}/${target.kind}/${target.id}/`;
    const keySuffix = storageKey.startsWith(prefix) ? storageKey.slice(prefix.length) : '';
    // Keys are generated with a random UUID followed by one sanitized filename segment.
    // The target prefix prevents a completion request from deleting another target's object.
    if (
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}-.+$/i.test(
        keySuffix,
      ) ||
      keySuffix.includes('/')
    )
      throw new StorageError('Upload key does not belong to this target', 'FORBIDDEN', 403);
  }
  async upload(actor: FileActor, input: UploadInput): Promise<StoredDocument> {
    await assertTargetAccess(this.access, actor, input.target);
    const kind = kindFor(actor, input.target, input.kind);
    const { canonicalMime } = validateUpload({
      fileName: input.fileName,
      mimeType: input.mimeType,
      sizeBytes: input.body.byteLength,
      body: input.body,
    });
    if (kind === 'PHOTO') await this.assertPhotoCapacity(actor, input.target);
    const name = sanitizeFileName(input.fileName);
    const storageKey = this.keyFor(actor, input.target, name);
    await this.storage.put(storageKey, input.body, canonicalMime);
    try {
      return await this.createDocument(actor, input.target, kind, {
        organizationId: actor.organizationId,
        ...this.targetFields(input.target),
        kind,
        name,
        storageKey,
        sizeBytes: input.body.byteLength,
        mimeType: canonicalMime,
        contentSha256: createHash('sha256').update(input.body).digest('hex'),
      });
    } catch (e) {
      await this.storage.delete(storageKey).catch(() => undefined);
      throw e;
    }
  }
  /** Signed direct-upload: validates metadata and returns a PUT URL without recording a Document. */
  async createSignedUpload(
    actor: FileActor,
    input: SignedUploadInput,
  ): Promise<{ uploadUrl: string; storageKey: string }> {
    await assertTargetAccess(this.access, actor, input.target);
    const kind = kindFor(actor, input.target, input.kind);
    const { canonicalMime } = validateUploadMeta(input);
    if (kind === 'PHOTO') await this.assertPhotoCapacity(actor, input.target);
    const name = sanitizeFileName(input.fileName);
    const storageKey = this.keyFor(actor, input.target, name);
    const uploadUrl = await this.storage.getSignedUrl(storageKey, {
      method: 'PUT',
      contentType: canonicalMime,
      contentLength: input.sizeBytes,
    });
    if (!uploadUrl)
      throw new StorageError(
        'Signed upload is not available with the local storage driver; use server upload',
        'CONFIG',
        501,
      );
    return { uploadUrl, storageKey };
  }
  /** The document an upload has become already. Its content has to stay. */
  private async recordedUpload(
    actor: FileActor,
    storageKey: string,
  ): Promise<StoredDocument | null> {
    const recorded = await this.repo.findByStorageKey(actor.organizationId, storageKey);
    if (recorded) await assertDocumentAccess(this.access, actor, recorded);
    return recorded;
  }
  /**
   * Verifies the uploaded object before recording it; a failed completion removes the object.
   * Asked again about an upload it has recorded, it only answers with that document.
   */
  async completeSignedUpload(
    actor: FileActor,
    input: CompleteSignedUploadInput,
  ): Promise<StoredDocument> {
    await assertTargetAccess(this.access, actor, input.target);
    this.assertSignedUploadKey(actor, input.target, input.storageKey);
    const kind = kindFor(actor, input.target, input.kind);
    const before = await this.recordedUpload(actor, input.storageKey);
    if (before) return before;
    try {
      const { canonicalMime } = validateUploadMeta(input);
      const object = await this.storage.get(input.storageKey);
      if (!object) throw notFoundError('Uploaded file not found');
      if (object.contentType?.trim().toLowerCase() !== canonicalMime)
        throw new StorageError('Stored content type does not match the expected file type');
      validateUpload({
        fileName: input.fileName,
        mimeType: canonicalMime,
        sizeBytes: input.sizeBytes,
        body: object.body,
      });
      const name = sanitizeFileName(input.fileName);
      return await this.createDocument(actor, input.target, kind, {
        organizationId: actor.organizationId,
        ...this.targetFields(input.target),
        kind,
        name,
        storageKey: input.storageKey,
        sizeBytes: object.body.byteLength,
        mimeType: canonicalMime,
        contentSha256: createHash('sha256').update(object.body).digest('hex'),
      });
    } catch (e) {
      // The same completion may have come twice at once.
      const meanwhile = await this.recordedUpload(actor, input.storageKey);
      if (meanwhile) return meanwhile;
      await this.storage.delete(input.storageKey).catch(() => undefined);
      throw e;
    }
  }
  async list(actor: FileActor, target: FileTarget): Promise<StoredDocument[]> {
    await assertTargetAccess(this.access, actor, target);
    await this.beforeList?.(actor, target);
    const documents = await this.repo.listByTarget(actor.organizationId, target);
    return sortPhotos(documents.filter((doc) => !hiddenFrom(actor, doc)));
  }

  private async photosForTarget(
    actor: FileActor,
    target: FileTarget,
  ): Promise<StoredDocument[]> {
    const docs = await this.repo.listByTarget(actor.organizationId, target);
    return docs.filter((d) => targetMatches(d, target));
  }

  private async assertPhotosBelong(
    actor: FileActor,
    target: FileTarget,
    ids: string[],
  ): Promise<StoredDocument[]> {
    const docs = await this.photosForTarget(actor, target);
    const byId = new Map(docs.map((d) => [d.id, d]));
    for (const id of ids) {
      const doc = byId.get(id);
      if (!doc) {
        const elsewhere = await this.repo.findById(actor.organizationId, id).catch(() => null);
        if (elsewhere) throw validationError('Photo does not belong to this target');
        throw notFoundError('Photo not found');
      }
      if (doc.kind !== 'PHOTO') throw validationError('Only photos can be ordered');
    }
    return docs;
  }

  async reorderPhotos(
    actor: FileActor,
    target: FileTarget,
    orderedIds: string[],
  ): Promise<StoredDocument[]> {
    await assertTargetAccess(this.access, actor, target);
    assertUploadAllowed(actor, 'PHOTO');
    if (!Array.isArray(orderedIds) || orderedIds.length === 0)
      throw validationError('orderedIds must be a non-empty array');
    if (orderedIds.some((id) => typeof id !== 'string' || !id))
      throw validationError('orderedIds must contain photo ids');
    if (new Set(orderedIds).size !== orderedIds.length)
      throw validationError('orderedIds must not contain duplicates');
    const docs = await this.assertPhotosBelong(actor, target, orderedIds);
    if (docs.filter((d) => d.kind === 'PHOTO').length !== orderedIds.length)
      throw validationError('orderedIds must include every photo on this target');
    if (this.repo.reorderPhotos) {
      const updated = await this.repo.reorderPhotos(actor.organizationId, target, orderedIds);
      return sortPhotos(updated.filter((d) => d.kind === 'PHOTO'));
    }
    if (!this.repo.update) throw new StorageError('Photo ordering is unavailable', 'CONFIG', 501);
    const byId = new Map(docs.map((d) => [d.id, d]));
    for (const [index, id] of orderedIds.entries()) {
      const doc = byId.get(id)!;
      doc.sortOrder = index;
      await this.repo.update(id, { sortOrder: index });
    }
    return sortPhotos(docs.filter((d) => d.kind === 'PHOTO'));
  }

  async setCover(
    actor: FileActor,
    target: FileTarget,
    documentId: string,
  ): Promise<StoredDocument[]> {
    await assertTargetAccess(this.access, actor, target);
    assertUploadAllowed(actor, 'PHOTO');
    if (typeof documentId !== 'string' || !documentId)
      throw validationError('documentId is required');
    await this.assertPhotosBelong(actor, target, [documentId]);
    if (this.repo.setCover) {
      const updated = await this.repo.setCover(actor.organizationId, target, documentId);
      return sortPhotos(updated.filter((d) => d.kind === 'PHOTO'));
    }
    if (!this.repo.update) throw new StorageError('Cover selection is unavailable', 'CONFIG', 501);
    const docs = await this.photosForTarget(actor, target);
    for (const doc of docs) {
      if (doc.kind !== 'PHOTO') continue;
      const isCover = doc.id === documentId;
      if ((doc.isCover ?? false) !== isCover) {
        doc.isCover = isCover;
        await this.repo.update(doc.id, { isCover });
      }
    }
    return sortPhotos(docs.filter((d) => d.kind === 'PHOTO'));
  }
  async getDocument(actor: FileActor, id: string): Promise<StoredDocument> {
    const doc = await this.repo.findById(actor.organizationId, id);
    if (!doc) throw notFoundError('File not found');
    await assertDocumentAccess(this.access, actor, doc);
    return doc;
  }
  async download(
    actor: FileActor,
    id: string,
  ): Promise<{ document: StoredDocument; body: Uint8Array; signedUrl: string | null }> {
    const document = await this.getDocument(actor, id);
    // Proxy downloads through this origin so the response gets a trusted MIME type,
    // attachment policy and nosniff header instead of relying on bucket response headers.
    const obj = await this.storage.get(document.storageKey);
    if (!obj) throw notFoundError('File content not found');
    return { document, body: obj.body, signedUrl: null };
  }
  async delete(actor: FileActor, id: string): Promise<void> {
    if (actor.role !== 'MANAGER' && actor.role !== 'HELPER')
      throw new StorageError('Forbidden', 'FORBIDDEN', 403);
    const document = await this.getDocument(actor, id);
    // A helper may look at more than they may take away.
    if (actor.role === 'HELPER')
      await assertTargetAccess(this.access, actor, targetOf(document));
    if (document.agreementFiles?.length)
      throw new StorageError('Agreement documents must be retained', 'FORBIDDEN', 403);
    if (document.conditionEntryId)
      throw new StorageError('Remove this photo where the condition is', 'FORBIDDEN', 403);
    if (document.messageId)
      throw new StorageError('What was sent stays as it is', 'FORBIDDEN', 403);
    if (document.houseRuleId)
      throw new StorageError('Edit the house rule to remove its files', 'FORBIDDEN', 403);
    if (this.repo.deleteWithStorage)
      return this.repo.deleteWithStorage(document, () => this.storage.delete(document.storageKey));
    await this.storage.delete(document.storageKey);
    await this.repo.delete(document.id);
  }
}

/** Production wiring: Prisma repository + Prisma access + configured adapter. Lazy imports. */
export async function createPrismaFileService(): Promise<FileService> {
  const [{ db }, { createPrismaFileAccess }, { getStorage }] = await Promise.all([
    import('@/lib/db/client'),
    import('./access'),
    import('./config'),
  ]);
  const targetWhere = (orgId: string, target: FileTarget) => ({
    organizationId: orgId,
    [HOLDS[target.kind]]: target.id,
  });
  const galleryPhotoWhere = (target: FileTarget) =>
    target.kind === 'lease' ? {} : { maintenancePhoto: { is: null as null } };
  const visibleTargetWhere = (orgId: string, target: FileTarget) => ({
    ...targetWhere(orgId, target),
    ...(target.kind === 'lease' ? {} : {
      OR: [{ kind: { not: 'PHOTO' as const } }, { maintenancePhoto: { is: null as null } }],
    }),
  });
  const agreementInclude = {
    maintenancePhoto: { select: { id: true } },
    depositLetterOf: { select: { id: true } },
    agreementFiles: {
      include: {
        agreement: {
          select: { version: true, signedAt: true, supersededAt: true, archiveStatus: true },
        },
      },
    },
  } as const;
  /** What a deposit paid for keeps its files once its tenants have been told. */
  const holdOpen = async (tx: Prisma.TransactionClient, deductionId: string) => {
    const [found] = await tx.$queryRaw<{ sentAt: Date | null }[]>`
      SELECT r."sentAt" FROM "DepositReturn" r
      JOIN "DepositDeduction" d ON d."returnId" = r.id
      WHERE d.id = ${deductionId} FOR UPDATE OF r`;
    if (!found || found.sentAt)
      throw new StorageError('This statement was sent. Reopen it first', 'FORBIDDEN', 403);
  };
  const repo: DocumentRepository = {
    async create(input) {
      const { agreementFiles: _references, ...data } = input;
      void _references;
      const row = await db.$transaction(async (tx) => {
        if (input.depositDeductionId) await holdOpen(tx, input.depositDeductionId);
        return tx.document.create({ data: { ...data, sizeBytes: BigInt(input.sizeBytes) } });
      });
      return { ...row, sizeBytes: Number(row.sizeBytes) };
    },
    async countPhotos(orgId, target) {
      return db.document.count({ where: { ...targetWhere(orgId, target), kind: 'PHOTO', ...galleryPhotoWhere(target) } });
    },
    async createPhotoWithinLimit(input, max) {
      const { agreementFiles: _references, ...data } = input;
      void _references;
      const target: FileTarget = input.propertyId
        ? { kind: 'property', id: input.propertyId }
        : input.unitId
          ? { kind: 'unit', id: input.unitId }
          : { kind: 'lease', id: input.leaseId ?? '' };
      const lockKey = `photo-target:${input.organizationId}:${target.kind}:${target.id}`;
      const row = await db.$transaction(async (tx) => {
        // Serialize concurrent photo inserts for this target across processes;
        // the count and insert below then cannot race past the limit.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey}))`;
        const where = { ...targetWhere(input.organizationId, target), kind: 'PHOTO' as const, ...galleryPhotoWhere(target) };
        const used = await tx.document.count({ where });
        assertPhotoWithinLimit(target, used, max);
        const top = await tx.document.findFirst({
          where,
          orderBy: { sortOrder: 'desc' },
          select: { sortOrder: true },
        });
        const sortOrder = top?.sortOrder != null ? top.sortOrder + 1 : used;
        return tx.document.create({
          data: { ...data, sortOrder, sizeBytes: BigInt(input.sizeBytes) },
        });
      });
      return { ...row, sizeBytes: Number(row.sizeBytes) };
    },
    async listByTarget(orgId, target) {
      const rows = await db.document.findMany({
        where: visibleTargetWhere(orgId, target),
        include: agreementInclude,
        orderBy: [
          { isCover: 'desc' },
          { sortOrder: { sort: 'asc', nulls: 'last' } },
          { createdAt: 'asc' },
        ],
      });
      return rows.map((r) => ({ ...r, sizeBytes: Number(r.sizeBytes) }));
    },
    async update(id, patch) {
      const row = await db.document.update({ where: { id }, data: patch });
      return { ...row, sizeBytes: Number(row.sizeBytes) };
    },
    async reorderPhotos(orgId, target, orderedIds) {
      const where = { ...targetWhere(orgId, target), ...galleryPhotoWhere(target) };
      const rows = await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`photo-target:${orgId}:${target.kind}:${target.id}`}))`;
        const existing = await tx.document.findMany({
          where: { ...where, kind: 'PHOTO' },
          select: { id: true, kind: true },
        });
        if (existing.length !== orderedIds.length || existing.some((r) => !orderedIds.includes(r.id)))
          throw validationError('orderedIds must include every photo on this target');
        for (const [index, id] of orderedIds.entries())
          await tx.document.update({ where: { id }, data: { sortOrder: index } });
        return tx.document.findMany({ where });
      });
      return rows.map((r) => ({ ...r, sizeBytes: Number(r.sizeBytes) }));
    },
    async setCover(orgId, target, documentId) {
      const where = { ...targetWhere(orgId, target), ...galleryPhotoWhere(target) };
      const rows = await db.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`photo-target:${orgId}:${target.kind}:${target.id}`}))`;
        const doc = await tx.document.findFirst({
          where: { ...where, id: documentId },
          select: { id: true, kind: true },
        });
        if (!doc || doc.kind !== 'PHOTO')
          throw validationError('Photo does not belong to this target');
        await tx.document.updateMany({
          where: { ...where, kind: 'PHOTO', isCover: true },
          data: { isCover: false },
        });
        await tx.document.update({ where: { id: documentId }, data: { isCover: true } });
        return tx.document.findMany({ where });
      });
      return rows.map((r) => ({ ...r, sizeBytes: Number(r.sizeBytes) }));
    },
    async findById(orgId, id) {
      const row = await db.document.findFirst({
        where: { id, organizationId: orgId },
        include: agreementInclude,
      });
      return row ? { ...row, sizeBytes: Number(row.sizeBytes) } : null;
    },
    async findByStorageKey(orgId, storageKey) {
      const row = await db.document.findFirst({
        where: { storageKey, organizationId: orgId },
        include: agreementInclude,
      });
      return row ? { ...row, sizeBytes: Number(row.sizeBytes) } : null;
    },
    async delete(id) {
      await db.document.delete({ where: { id } });
    },
    async deleteWithStorage(document, removeBytes) {
      const { copiesOf } = await import('@/lib/listings/photos');
      const copies = await db.$transaction(async (tx) => {
        if (document.leaseId)
          await tx.$queryRaw`SELECT "id" FROM "Lease" WHERE "id" = ${document.leaseId} FOR UPDATE`;
        const references = await tx.leaseAgreementFile.count({ where: { documentId: document.id } });
        if (references)
          throw new StorageError('Agreement documents must be retained', 'FORBIDDEN', 403);
        if (document.depositDeductionId) await holdOpen(tx, document.depositDeductionId);
        if (await tx.depositReturn.count({ where: { letterId: document.id } }))
          throw new StorageError('A deposit statement that was sent must be retained', 'FORBIDDEN', 403);
        const shown = await copiesOf(tx, document.organizationId, document.id);
        await removeBytes();
        await tx.document.delete({ where: { id: document.id } });
        return shown;
      });
      // Nobody may see it in a listing any more, either.
      await removeStored(copies);
    },
  };
  return new FileService(
    getStorage(), repo, await createPrismaFileAccess(), process.env,
    async (actor, target) => {
      if (target.kind !== 'lease') return;
      const { runLeaseArchiveSweep } = await import('@/lib/esign/archive');
      await runLeaseArchiveSweep(actor.organizationId, db, { leaseId: target.id, limit: 2 })
        .catch(() => undefined);
    },
  );
}
