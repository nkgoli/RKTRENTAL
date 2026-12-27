import type { Area } from '@/lib/auth/areas';
import type { AuthRole } from '@/lib/auth/session';

export const MAX_FILE_BYTES = 25 * 1024 * 1024;

export type FileTargetKind =
  | 'lease'
  | 'property'
  | 'unit'
  | 'expense'
  | 'condition'
  | 'deduction'
  | 'message'
  | 'rule';
export interface FileTarget {
  kind: FileTargetKind;
  id: string;
}
export type DocumentKindValue =
  | 'LEASE'
  | 'ADDENDUM'
  | 'DISCLOSURE'
  | 'NOTICE'
  | 'INSPECTION'
  | 'ID'
  | 'PHOTO'
  | 'RECEIPT'
  | 'OTHER';

export interface AllowedType {
  extensions: string[];
  mimeTypes: string[];
  canonicalMime: string;
}
export const ALLOWED_TYPES: Record<string, AllowedType> = {
  pdf: { extensions: ['.pdf'], mimeTypes: ['application/pdf'], canonicalMime: 'application/pdf' },
  jpg: {
    extensions: ['.jpg', '.jpeg'],
    mimeTypes: ['image/jpeg'],
    canonicalMime: 'image/jpeg',
  },
  png: { extensions: ['.png'], mimeTypes: ['image/png'], canonicalMime: 'image/png' },
  heic: {
    extensions: ['.heic', '.heif'],
    mimeTypes: ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'],
    canonicalMime: 'image/heic',
  },
  doc: {
    extensions: ['.doc'],
    mimeTypes: ['application/msword'],
    canonicalMime: 'application/msword',
  },
  docx: {
    extensions: ['.docx'],
    mimeTypes: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
    canonicalMime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  },
};
export const ALLOWED_EXTENSIONS = Object.values(ALLOWED_TYPES).flatMap((t) => t.extensions);

export interface FileActor {
  subjectId: string;
  organizationId: string;
  role: AuthRole;
  /** What a helper may work on. */
  areas?: Area[];
  tenantId?: string;
}

export interface StoredDocument {
  id: string;
  organizationId: string;
  leaseId: string | null;
  propertyId: string | null;
  unitId: string | null;
  expenseId?: string | null;
  /** A photo of a room, as somebody moved in or out. */
  conditionEntryId?: string | null;
  /** What shows the cost of something taken off a deposit. */
  depositDeductionId?: string | null;
  /** What came with a message. */
  messageId?: string | null;
  /** The house rule it says, or says more about. */
  houseRuleId?: string | null;
  kind: DocumentKindValue;
  name: string;
  storageKey: string;
  sizeBytes: number;
  mimeType: string;
  isCover?: boolean;
  sortOrder?: number | null;
  caption?: string | null;
  contentSha256?: string | null;
  agreementFiles?: AgreementFileReference[];
  /** Set on a photo of a repair. */
  maintenancePhoto?: { id: string } | null;
  /** Set on the letter that says what became of a deposit. */
  depositLetterOf?: { id: string } | null;
  /** Set on an addendum that stays out of the lease's next version. */
  leftOutAt?: Date | null;
  createdAt: Date;
}
/** A file before it is kept. What it is shown with comes later. */
export type NewDocument = Omit<
  StoredDocument,
  'id' | 'createdAt' | 'maintenancePhoto' | 'depositLetterOf'
>;

export interface AgreementFileReference {
  agreementId: string;
  slot: string;
  sha256: string;
  agreement: { version: number; signedAt: Date | null; supersededAt?: Date | null; archiveStatus: string };
}

export interface StorageObject {
  body: Uint8Array;
  contentType?: string;
}

export interface StorageAdapter {
  readonly driver: string;
  put(key: string, body: Uint8Array, contentType: string): Promise<void>;
  get(key: string): Promise<StorageObject | null>;
  delete(key: string): Promise<void>;
  /** Signed URL for direct client transfer; null when the driver cannot sign (local dev). */
  getSignedUrl(
    key: string,
    opts: {
      method: 'GET' | 'PUT';
      expiresInSeconds?: number;
      contentType?: string;
      contentLength?: number;
    },
  ): Promise<string | null>;
}

/** What a form about a file asks for. */
export type FileField = 'name' | 'kind' | 'caption' | 'target';

export class StorageError extends Error {
  constructor(
    message: string,
    readonly code: 'VALIDATION' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFIG' | 'STORAGE' = 'VALIDATION',
    readonly status = 400,
    /** What was wrong in what somebody entered. */
    readonly field?: FileField,
  ) {
    super(message);
    this.name = 'StorageError';
  }
}
export function validationError(m: string, field?: FileField) {
  return new StorageError(m, 'VALIDATION', 400, field);
}
export function forbiddenError(m = 'Forbidden') {
  return new StorageError(m, 'FORBIDDEN', 403);
}
export function notFoundError(m = 'Not found') {
  return new StorageError(m, 'NOT_FOUND', 404);
}
