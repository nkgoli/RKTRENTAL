import sharp from 'sharp';

/** Larger than any phone's: nothing that small in bytes should fill the memory. */
export const MOST_PIXELS = 100_000_000;

export type WebPicture = { body: Uint8Array; width: number; height: number };

/**
 * A photo for a page that everybody can open: upright, no wider or higher than each of the sizes, and
 * without what the camera wrote into it, such as where it was taken. The largest size comes first.
 * Null when it is no picture that can be read.
 */
export async function webPictures(
  photo: Uint8Array,
  sizes: readonly number[],
): Promise<WebPicture[] | null> {
  const made: WebPicture[] = [];
  try {
    for (const size of [...sizes].sort((a, b) => b - a)) {
      const { data, info } = await sharp(made[0]?.body ?? photo, {
        autoOrient: true,
        limitInputPixels: MOST_PIXELS,
      })
        .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 80, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });
      made.push({ body: data, width: info.width, height: info.height });
    }
    return made;
  } catch {
    return null;
  }
}
