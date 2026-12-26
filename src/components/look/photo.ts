/** As long as the longest side of what is kept, and enough for a tile on any screen. */
const LONGEST_SIDE = 2000;
const TILE_SIDE = 480;

/** Null when it is no larger than that already. */
function drawn(picture: HTMLImageElement, longest: number): Promise<Blob | null> {
  const { naturalWidth: width, naturalHeight: height } = picture;
  const scale = longest / Math.max(width, height);
  if (scale >= 1) return Promise.resolve(null);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.85));
}

/** A camera's photo is made smaller before it is sent: a slow connection takes a minute for it. */
export async function prepared(photo: File): Promise<{ large: Blob; tile: string | null }> {
  const url = URL.createObjectURL(photo);
  try {
    const picture = new Image();
    picture.src = url;
    await picture.decode();
    const large = await drawn(picture, LONGEST_SIDE);
    const tile = await drawn(picture, TILE_SIDE);
    return {
      large: large && large.size < photo.size ? large : photo,
      tile: URL.createObjectURL(tile ?? photo),
    };
  } catch {
    // The server says what is wrong with it.
    return { large: photo, tile: null };
  } finally {
    URL.revokeObjectURL(url);
  }
}
