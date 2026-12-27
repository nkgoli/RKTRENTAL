import { createHash } from 'node:crypto';
import { newId } from '@/lib/new-id';
import { webPictures } from './pictures';
import { removeStored } from './remove';
import { StorageError, type StorageAdapter } from './types';
import { sanitizeFileName, validateUpload } from './validation';

/** Files that come with something written, and are kept in one step with it. */

export type NewFile = { name: string; type: string; body: Uint8Array };
export type KeptFile = {
  kind: 'PHOTO' | 'OTHER';
  name: string;
  mimeType: string;
  storageKey: string;
  body: Uint8Array;
};
type Storage = Pick<StorageAdapter, 'put' | 'delete'>;

/** Enough to read a letter in it. */
const LONGEST_SIDE = 2000;

/** Why a file can't be kept: it is of another kind than its name says, or no picture that can be read. */
export type Unfit = 'kind' | 'unreadable';

/** What is kept of a file: a photo upright, and without where it was taken. */
export async function keptOf(
  organizationId: string,
  /** What it comes with. */
  what: 'message' | 'rule',
  { name, type: mimeType, body }: NewFile,
): Promise<KeptFile | Unfit> {
  let type: string;
  try {
    ({ canonicalMime: type } = validateUpload({
      fileName: name,
      mimeType,
      sizeBytes: body.byteLength,
      body,
    }));
  } catch (error) {
    if (error instanceof StorageError) return 'kind';
    throw error;
  }
  const place = `org/${organizationId}/${what}/${newId()}`;
  if (type !== 'image/jpeg' && type !== 'image/png') {
    const called = sanitizeFileName(name);
    return { kind: 'OTHER', name: called, mimeType: type, storageKey: `${place}-${called}`, body };
  }
  const [picture] = (await webPictures(body, [LONGEST_SIDE])) ?? [];
  if (!picture) return 'unreadable';
  return {
    kind: 'PHOTO',
    name: sanitizeFileName(`${name.replace(/\.[^.]*$/, '')}.jpg`),
    mimeType: 'image/jpeg',
    storageKey: `${place}.jpg`,
    body: picture.body,
  };
}

/** The record of one, beside what it comes with. */
export const recordOf = ({ body, ...file }: KeptFile, sortOrder: number) => ({
  ...file,
  sortOrder,
  sizeBytes: BigInt(body.byteLength),
  contentSha256: createHash('sha256').update(body).digest('hex'),
});

/** Keeps the files while they are written down. `away` takes them away, and so does an error. */
export async function withFiles<T>(
  files: readonly KeptFile[],
  storage: Storage,
  write: (away: () => Promise<void>) => Promise<T>,
): Promise<T> {
  const away = () =>
    removeStored(
      files.map(({ storageKey }) => storageKey),
      (key) => storage.delete(key),
    );
  try {
    for (const { storageKey, body, mimeType } of files)
      await storage.put(storageKey, body, mimeType);
    return await write(away);
  } catch (error) {
    await away();
    throw error;
  }
}

/** The files of a form, read into memory. */
export const readFiles = (files: readonly File[]): Promise<NewFile[]> =>
  Promise.all(
    files.map(async (file) => ({
      name: file.name,
      type: file.type,
      body: new Uint8Array(await file.arrayBuffer()),
    })),
  );
