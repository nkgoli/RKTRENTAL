import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { webPictures } from '@/lib/storage/pictures';

/** A picture whose left half is red and whose right half is blue. */
const halves = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 3, background: '#0000ff' } }).composite([
    {
      input: { create: { width: width / 2, height, channels: 3, background: '#ff0000' } },
      left: 0,
      top: 0,
    },
  ]);
const colorAt = async (picture: Uint8Array, left: number, top: number) => {
  const { data } = await sharp(picture)
    .extract({ left, top, width: 1, height: 1 })
    .raw()
    .toBuffer({ resolveWithObject: true });
  return data[0] > 200 ? 'red' : data[2] > 200 ? 'blue' : `${[...data]}`;
};

describe('a photo for everybody', () => {
  it('is there large and small', async () => {
    const photo = await halves(3000, 1500).png().toBuffer();
    const [large, small] = (await webPictures(photo, [640, 1600]))!;
    expect([large, small].map(({ width, height }) => [width, height])).toEqual([
      [1600, 800],
      [640, 320],
    ]);
    for (const { body } of [large, small])
      expect((await sharp(body).metadata()).format).toBe('jpeg');
    expect(small.body.byteLength).toBeLessThan(large.body.byteLength);
  });

  it('is never larger than it was', async () => {
    const photo = await halves(500, 300).jpeg().toBuffer();
    const made = (await webPictures(photo, [1600, 640]))!;
    expect(made.map(({ width, height }) => [width, height])).toEqual([
      [500, 300],
      [500, 300],
    ]);
  });

  it('stands upright and doesn’t say where it was taken', async () => {
    // Held sideways, with the place written into it.
    const photo = await halves(800, 400)
      .withExif({
        IFD0: { Make: 'Phone' },
        IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '30/1 15/1 0/1' },
      })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();
    const before = await sharp(photo).metadata();
    expect(before.exif).toBeDefined();
    expect(before.orientation).toBe(6);
    for (const { body, width, height } of (await webPictures(photo, [1600, 200]))!) {
      expect(height).toBe(width * 2);
      expect(await colorAt(body, Math.round(width / 2), 5)).toBe('red');
      expect(await colorAt(body, Math.round(width / 2), height - 5)).toBe('blue');
      const { exif, orientation, icc, xmp } = await sharp(body).metadata();
      expect([exif, icc, xmp]).toEqual([undefined, undefined, undefined]);
      expect(orientation ?? 1).toBe(1);
    }
  });

  it('has a white ground where it had none', async () => {
    const clear = await sharp({
      create: { width: 40, height: 40, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
    })
      .png()
      .toBuffer();
    const [{ body }] = (await webPictures(clear, [40]))!;
    const { data } = await sharp(body).raw().toBuffer({ resolveWithObject: true });
    expect(Math.min(...data.subarray(0, 3))).toBeGreaterThan(250);
  });

  it('must be a picture, and no huge one', async () => {
    expect(await webPictures(new TextEncoder().encode('%PDF-1.7'), [640])).toBeNull();
    expect(await webPictures(new Uint8Array(), [640])).toBeNull();
    const cut = (await halves(400, 300).jpeg().toBuffer()).subarray(0, 200);
    expect(await webPictures(cut, [640])).toBeNull();
    // A few bytes that would open into more than 100 million pixels.
    const huge = await sharp({
      create: { width: 12_000, height: 9_000, channels: 3, background: '#ffffff' },
      limitInputPixels: false,
    })
      .png()
      .toBuffer();
    expect(huge.byteLength).toBeLessThan(500_000);
    expect(await webPictures(huge, [640])).toBeNull();
  }, 20_000);
});
