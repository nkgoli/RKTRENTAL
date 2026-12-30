import { seenOnWhite, type Part } from '@/lib/company/ink';
import type { Logo } from '@/lib/company/core';
import { MAX_FILE_BYTES } from '@/lib/storage/types';

/** Sharp on every screen and on paper. */
const LARGEST = 1600;

/** `href` shows it before it is kept. */
export type ChosenLogo = Logo & { file: Blob };

/**
 * A picture as the logo it will be: only what can be seen of it on white paper. Every picture that the
 * browser can show will do, also a drawing.
 */
export async function logoFrom(chosen: File): Promise<ChosenLogo | { problem: string }> {
  if (chosen.size > MAX_FILE_BYTES) return { problem: 'A logo can have up to 25 MB.' };
  const href = URL.createObjectURL(chosen);
  try {
    const picture = new Image();
    picture.src = href;
    await picture.decode();
    const [width, height] = [picture.naturalWidth, picture.naturalHeight];
    // A drawing is as sharp as it is large.
    const most = chosen.type === 'image/svg+xml' ? Infinity : 1;
    const scale = Math.min(LARGEST / width, LARGEST / height, most);
    const all = { left: 0, top: 0, width: width * scale, height: height * scale };
    const whole = drawn(picture, all, all);
    const part = seenOnWhite(
      whole.getContext('2d')!.getImageData(0, 0, whole.width, whole.height).data,
      whole.width,
      whole.height,
    );
    if (!part) return { problem: 'This logo can’t be seen on white.' };
    const canvas = drawn(whole, part, { ...part, left: 0, top: 0 });
    const file = await new Promise<Blob>((done, fail) =>
      canvas.toBlob((blob) => (blob ? done(blob) : fail()), 'image/png'),
    );
    return { href: URL.createObjectURL(file), width: part.width, height: part.height, file };
  } catch {
    return { problem: 'This picture can’t be read. Choose a PNG or JPG.' };
  } finally {
    URL.revokeObjectURL(href);
  }
}

/** This part of a picture, on a canvas of its own. */
function drawn(picture: CanvasImageSource, from: Part, to: Part): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(to.width));
  canvas.height = Math.max(1, Math.round(to.height));
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high';
  if (from === to) context.drawImage(picture, 0, 0, canvas.width, canvas.height);
  else context.drawImage(picture, -from.left, -from.top);
  return canvas;
}
