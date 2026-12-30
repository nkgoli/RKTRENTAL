import sharp from 'sharp';
import { MOST_PIXELS } from '@/lib/storage/pictures';
import { seenOnWhite } from './ink';

/** Sharp on every screen and on paper: it is shown at a third of that, or smaller. */
const LARGEST = { width: 640, height: 240 };
/** Enough to find its edges in. */
const WORKABLE = 2000;
const KINDS = ['png', 'jpeg', 'webp'];

export type LogoFile = { body: Uint8Array; width: number; height: number };

/** A logo as it is kept: a PNG as large as it is ever needed, without the empty space around it. */
export async function readLogo(file: Uint8Array): Promise<LogoFile | { problem: string }> {
  try {
    const { format } = await sharp(file, { limitInputPixels: MOST_PIXELS }).metadata();
    if (!KINDS.includes(format)) return { problem: 'Choose a PNG or JPG.' };
    const picture = await sharp(file, { limitInputPixels: MOST_PIXELS, autoOrient: true })
      .resize({ width: WORKABLE, height: WORKABLE, fit: 'inside', withoutEnlargement: true })
      .toColorspace('srgb')
      .ensureAlpha()
      .png()
      .toBuffer();
    const raw = await sharp(picture).raw().toBuffer({ resolveWithObject: true });
    const part = seenOnWhite(raw.data, raw.info.width, raw.info.height);
    if (!part) return { problem: 'This logo can’t be seen on white.' };
    const { data, info } = await sharp(picture)
      .extract(part)
      .resize({ ...LARGEST, fit: 'inside', withoutEnlargement: true })
      .png({ compressionLevel: 9 })
      .toBuffer({ resolveWithObject: true });
    return { body: data, width: info.width, height: info.height };
  } catch {
    return { problem: 'This picture can’t be read. Choose another one.' };
  }
}
