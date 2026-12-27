import { PDFDocument, type PDFPage } from 'pdf-lib';
import { picturesOf } from '@/lib/condition/pdf';
import type { WebPicture } from '@/lib/storage/pictures';
import type { StorageAdapter } from '@/lib/storage/types';
import { LEFT, RIGHT, STYLES, type Paper } from './paper';

/** Files that go with a letter. */

/** A photo, the pages of a PDF, or neither where the file can't be read. */
export type Enclosed = { name: string; photo?: WebPicture; pages?: PDFDocument };

export async function enclosed(
  files: readonly { id: string; name: string; mimeType: string; storageKey: string }[],
  storage: Pick<StorageAdapter, 'get'>,
): Promise<Enclosed[]> {
  const pictures = await picturesOf(
    files.filter(({ mimeType }) => mimeType.startsWith('image/')),
    storage,
  );
  const all: Enclosed[] = [];
  for (const { id, name, mimeType, storageKey } of files) {
    const photo = pictures.get(id);
    const file = mimeType === 'application/pdf' ? await storage.get(storageKey) : null;
    const pages = file && (await PDFDocument.load(file.body).catch(() => null));
    all.push({ name, ...(photo && { photo }), ...(pages && { pages }) });
  }
  return all;
}

/**
 * Names them and draws the photos. The pages of the PDFs keep their own look and come last: the answer
 * adds them, once every other page is there.
 */
export async function drawEnclosed(
  paper: Paper,
  heading: string,
  /** With names that can be printed. */
  files: readonly Enclosed[],
): Promise<() => void> {
  const own: PDFPage[] = [];
  const photos = [];
  const others: string[] = [];
  for (const { name, photo, pages } of files) {
    if (photo) {
      photos.push({ photo, label: name });
      continue;
    }
    const copies = pages && (await copied(pages, paper.pdf));
    if (copies) own.push(...copies);
    others.push(copies ? `${name}, attached` : `${name}, can’t be shown`);
  }
  if (files.length) {
    paper.heading(heading, photos.length ? 220 : 40);
    paper.lines(
      others.flatMap((words) => paper.wrap(words, RIGHT - LEFT, STYLES.body)),
      LEFT,
      STYLES.body,
    );
    if (others.length && photos.length) paper.y -= 10;
    await paper.inTwos(photos);
  }
  return () => {
    for (const page of own) paper.pdf.addPage(page);
  };
}

/** All pages of a file. Some only begin like a PDF. */
async function copied(from: PDFDocument, to: PDFDocument): Promise<PDFPage[] | undefined> {
  try {
    const pages = await to.copyPages(from, from.getPageIndices());
    return pages.length ? pages : undefined;
  } catch {
    return undefined;
  }
}
