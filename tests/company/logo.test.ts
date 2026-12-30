import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { seenOnWhite } from '@/lib/company/ink';
import { readLogo, type LogoFile } from '@/lib/company/logo';

const GREEN = { r: 15, g: 122, b: 95, alpha: 1 };
const CLEAR = { r: 0, g: 0, b: 0, alpha: 0 };
const WHITE = { r: 255, g: 255, b: 255, alpha: 1 };
const box = (width: number, height: number, background: typeof GREEN) =>
  sharp({ create: { width, height, channels: 4, background } });
/** A mark of this size on a sheet, this far from its corner. */
const sheet = async (
  [width, height]: [number, number],
  [left, top, wide, high]: [number, number, number, number],
  { ink = GREEN, paper = CLEAR } = {},
) => {
  const input = await box(wide, high, ink).png().toBuffer();
  return box(width, height, paper).composite([{ input, left, top }]);
};
const kept = async (file: Uint8Array) => {
  const logo = (await readLogo(file)) as LogoFile;
  const { width, height, format } = await sharp(logo.body).metadata();
  expect({ width, height, format }).toEqual({
    ...{ width: logo.width, height: logo.height, format: 'png' },
  });
  return logo;
};

describe('the part of a picture that can be seen on white', () => {
  /** Rows of dots: ink, clear, white, half ink, and a gray that is almost white. */
  const seen = (...rows: string[]) => {
    const color: Record<string, number[]> = {
      ...{ '#': [0, 0, 0, 255], '.': [0, 0, 0, 0], o: [255, 255, 255, 255] },
      ...{ '+': [0, 0, 0, 128], '-': [240, 240, 240, 255], ',': [0, 0, 0, 15] },
    };
    const pixels = Uint8Array.from(rows.flatMap((row) => [...row].flatMap((dot) => color[dot])));
    return seenOnWhite(pixels, rows[0].length, rows.length);
  };

  it('is where its ink is, with the soft edge around that', () => {
    expect(seen('......', '......', '...#..', '......', '......')).toEqual({
      ...{ left: 2, top: 1, width: 3, height: 3 },
    });
    expect(seen('#....#', '......', '#....#')).toEqual({ left: 0, top: 0, width: 6, height: 3 });
    expect(seen('oooooo', 'oo+ooo', 'oooooo')).toEqual({ left: 1, top: 0, width: 3, height: 3 });
  });

  it('is nothing where all of it is as light as the paper', () => {
    for (const row of ['......', 'oooooo', '------', ',,,,,,']) expect(seen(row, row)).toBeNull();
  });
});

describe('a logo that is handed in', () => {
  it('is kept as a PNG without the empty space around it', async () => {
    const drawn = await sheet([400, 300], [100, 80, 200, 50]);
    expect(await kept(await drawn.png().toBuffer())).toMatchObject({ width: 202, height: 52 });
    const scanned = await sheet([400, 300], [100, 80, 200, 50], { paper: WHITE });
    const logo = await kept(await scanned.jpeg({ quality: 95 }).toBuffer());
    // The edge of a JPG is a little softer.
    expect(logo.width).toBeGreaterThanOrEqual(202);
    expect(logo.width).toBeLessThan(220);
    expect(logo.height).toBeLessThan(70);
    expect(await kept(await drawn.webp({ lossless: true }).toBuffer())).toMatchObject({
      ...{ width: 202, height: 52 },
    });
  });

  it('is no larger than it is ever shown', async () => {
    const wide = await box(4000, 1000, GREEN).png().toBuffer();
    expect(await kept(wide)).toMatchObject({ width: 640, height: 160 });
    const tall = await box(1000, 4000, GREEN).png().toBuffer();
    expect(await kept(tall)).toMatchObject({ width: 60, height: 240 });
    const small = await box(30, 20, GREEN).png().toBuffer();
    expect(await kept(small)).toMatchObject({ width: 30, height: 20 });
  });

  it('stands upright, as it did on the phone that took it', async () => {
    const lying = await box(300, 100, GREEN)
      .flatten({ background: '#fff' })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();
    expect(await kept(lying)).toMatchObject({ width: 80, height: 240 });
  });

  it('keeps what is clear about it clear', async () => {
    const ring = await box(100, 100, GREEN)
      .composite([
        {
          input: await box(40, 40, { ...WHITE, alpha: 1 })
            .png()
            .toBuffer(),
          blend: 'dest-out',
        },
      ])
      .png()
      .toBuffer();
    const { body } = await kept(ring);
    const { data, info } = await sharp(body).raw().toBuffer({ resolveWithObject: true });
    const alpha = (x: number, y: number) => data[(y * info.width + x) * info.channels + 3];
    expect([alpha(50, 50), alpha(5, 5)]).toEqual([0, 255]);
  });

  it('says why when it is no use', async () => {
    const invisible = { problem: 'This logo can’t be seen on white.' };
    const white = await sheet([200, 100], [50, 20, 100, 50], { ink: WHITE });
    expect(await readLogo(await white.png().toBuffer())).toEqual(invisible);
    expect(await readLogo(await box(20, 20, CLEAR).png().toBuffer())).toEqual(invisible);
    const drawing =
      '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><path d="M0 0h9"/></svg>';
    expect(await readLogo(new TextEncoder().encode(drawing))).toEqual({
      ...{ problem: 'Choose a PNG or JPG.' },
    });
    expect(await readLogo(await box(9, 9, GREEN).gif().toBuffer())).toEqual({
      ...{ problem: 'Choose a PNG or JPG.' },
    });
    const broken = (await box(99, 99, GREEN).png().toBuffer()).subarray(0, 60);
    for (const file of [new TextEncoder().encode('a letter'), new Uint8Array(), broken])
      expect(await readLogo(file)).toEqual({
        ...{ problem: 'This picture can’t be read. Choose another one.' },
      });
  });
});
