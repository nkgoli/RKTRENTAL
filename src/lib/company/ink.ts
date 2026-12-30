/** From here on nobody can tell a color from the paper. */
const PALE = 235;

export type Part = { left: number; top: number; width: number; height: number };

/**
 * The part of a picture that can be seen on white paper, or null when nothing of it can. Its pixels are
 * red, green, blue and how opaque they are. Safe in the browser.
 */
export function seenOnWhite(
  pixels: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
): Part | null {
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      const light = pixels[at] * 0.3 + pixels[at + 1] * 0.59 + pixels[at + 2] * 0.11;
      if (((255 - light) * pixels[at + 3]) / 255 < 255 - PALE) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = y;
    }
  if (right < 0) return null;
  // The soft edge of the outermost letters belongs to it.
  [left, top] = [Math.max(0, left - 1), Math.max(0, top - 1)];
  [right, bottom] = [Math.min(width - 1, right + 1), Math.min(height - 1, bottom + 1)];
  return { left, top, width: right - left + 1, height: bottom - top + 1 };
}
