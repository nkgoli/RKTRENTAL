import type { DocumentKindValue } from './types';

/** What a file can be, in the order it is offered. A receipt stands with its cost instead. */
export const FILE_KINDS = [
  ['LEASE', 'Lease'],
  ['ADDENDUM', 'Addendum'],
  ['DISCLOSURE', 'Disclosure'],
  ['NOTICE', 'Notice'],
  ['INSPECTION', 'Inspection'],
  ['ID', 'ID'],
  ['PHOTO', 'Photo'],
  ['OTHER', 'Other'],
] as const satisfies readonly (readonly [DocumentKindValue, string])[];

export type FileKind = (typeof FILE_KINDS)[number][0];

export const isFileKind = (kind: string): kind is FileKind =>
  FILE_KINDS.some(([known]) => known === kind);

export const kindLabel = (kind: string): string =>
  FILE_KINDS.find(([known]) => known === kind)?.[1] ?? 'Other';

/** What a file of this format can be. Only a picture is a photo. */
export const kindsFor = (mimeType: string) =>
  FILE_KINDS.filter(([kind]) => kind !== 'PHOTO' || mimeType.startsWith('image/'));
