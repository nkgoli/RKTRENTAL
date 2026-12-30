import { deflateSync } from 'node:zlib';
import { HOME_LOOKS, type HomeLook, type Hue } from './looks';

const WIDTH = 1280;
const HEIGHT = 800;
/** Painted at twice the size and averaged down, so edges come out smooth. */
const OVER = 2;
/** Scenes are described on a sheet of 240 × 150. */
const SCALE = (WIDTH * OVER) / 240;

const GLASS = '#fff4d6';
const WHITE = '#ffffff';
const NAVY = '#133481';
const LEAF = '#1cb382';
const SPROUT = '#3fcf9f';
const SUN = '#ffc64d';

class Sheet {
  private readonly width = WIDTH * OVER;
  private readonly height = HEIGHT * OVER;
  private readonly pixels = new Uint32Array(this.width * this.height);

  private span(y: number, from: number, to: number, color: number) {
    const start = Math.max(0, Math.ceil(from - 0.5));
    const end = Math.min(this.width, Math.ceil(to - 0.5));
    if (end > start) this.pixels.fill(color, y * this.width + start, y * this.width + end);
  }
  poly(color: string, ...corners: [number, number][]) {
    const fill = parseInt(color.slice(1), 16);
    const points = corners.map(([x, y]) => [x * SCALE, y * SCALE] as const);
    const ys = points.map(([, y]) => y);
    const last = Math.min(this.height - 1, Math.ceil(Math.max(...ys)));
    for (let y = Math.max(0, Math.floor(Math.min(...ys))); y <= last; y++) {
      const crossings: number[] = [];
      points.forEach(([x1, y1], index) => {
        const [x2, y2] = points[(index + 1) % points.length]!;
        const at = y + 0.5;
        if (y1 <= at !== y2 <= at) crossings.push(x1 + ((at - y1) * (x2 - x1)) / (y2 - y1));
      });
      crossings.sort((a, b) => a - b);
      for (let i = 0; i + 1 < crossings.length; i += 2)
        this.span(y, crossings[i]!, crossings[i + 1]!, fill);
    }
  }
  rect(color: string, x: number, y: number, width: number, height: number) {
    this.poly(color, [x, y], [x + width, y], [x + width, y + height], [x, y + height]);
  }
  oval(color: string, cx: number, cy: number, rx: number, ry = rx) {
    const fill = parseInt(color.slice(1), 16);
    const last = Math.min(this.height - 1, Math.ceil((cy + ry) * SCALE));
    for (let y = Math.max(0, Math.floor((cy - ry) * SCALE)); y <= last; y++) {
      const part = 1 - ((y + 0.5 - cy * SCALE) / (ry * SCALE)) ** 2;
      if (part <= 0) continue;
      const half = rx * SCALE * Math.sqrt(part);
      this.span(y, cx * SCALE - half, cx * SCALE + half, fill);
    }
  }
  /** A line with round ends and corners. */
  line(color: string, width: number, ...points: [number, number][]) {
    points.forEach(([x, y], index) => {
      this.oval(color, x, y, width / 2);
      const before = points[index - 1];
      if (!before) return;
      const length = Math.hypot(x - before[0], y - before[1]) || 1;
      const dx = ((y - before[1]) / length) * (width / 2);
      const dy = ((x - before[0]) / length) * (width / 2);
      this.poly(color, [before[0] + dx, before[1] - dy], [x + dx, y - dy], [x - dx, y + dy], [before[0] - dx, before[1] + dy]);
    });
  }
  /** A rectangle with round corners. */
  tile(color: string, x: number, y: number, width: number, height: number, r = 4) {
    this.rect(color, x + r, y, width - 2 * r, height);
    this.rect(color, x, y + r, width, height - 2 * r);
    for (const cx of [x + r, x + width - r]) for (const cy of [y + r, y + height - r]) this.oval(color, cx, cy, r);
  }
  window(x: number, y: number, width = 14, height = 16) {
    this.tile(GLASS, x, y, width, height, 2);
    this.rect('#d8cfae', x + width / 2 - 0.7, y, 1.4, height);
    this.rect('#d8cfae', x, y + height / 2 - 0.7, width, 1.4);
  }
  door(color: string, x: number, y: number, width: number, height: number) {
    this.oval(color, x + width / 2, y + width / 2, width / 2);
    this.rect(color, x, y + width / 2, width, height - width / 2);
  }
  tree(x: number, small = false) {
    this.rect('#0b5e47', x - 1.5, 116, 3, 22);
    this.oval(small ? SPROUT : LEAF, x, small ? 111 : 101, small ? 8.5 : 11.5, small ? 17 : 23);
  }

  png(): Uint8Array {
    const { pixels, width } = this;
    const out = Buffer.alloc(HEIGHT * (1 + WIDTH * 3));
    let to = 0;
    for (let y = 0; y < HEIGHT; y++) {
      to++; // Each row opens with its filter type, 0.
      for (let x = 0; x < WIDTH; x++) {
        const at = (y * width + x) * OVER;
        const a = pixels[at]!, b = pixels[at + 1]!, c = pixels[at + width]!, d = pixels[at + width + 1]!;
        for (let shift = 16; shift >= 0; shift -= 8)
          out[to++] = (((a >>> shift) & 255) + ((b >>> shift) & 255) + ((c >>> shift) & 255) + ((d >>> shift) & 255) + 2) >> 2;
      }
    }
    return encode(out);
  }
}

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function chunk(name: string, body: Buffer) {
  const joined = Buffer.concat([Buffer.from(name), body]);
  let crc = 0xffffffff;
  for (const byte of joined) crc = crcTable[(crc ^ byte) & 255]! ^ (crc >>> 8);
  const output = Buffer.alloc(body.length + 12);
  output.writeUInt32BE(body.length, 0);
  output.write(name, 4);
  body.copy(output, 8);
  output.writeUInt32BE((crc ^ 0xffffffff) >>> 0, output.length - 4);
  return output;
}
function encode(rows: Buffer): Uint8Array {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(WIDTH, 0);
  header.writeUInt32BE(HEIGHT, 4);
  header[8] = 8;
  header[9] = 2;
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 6 })),
    chunk('IEND', Buffer.alloc(0)),
  ]));
}

function outdoors(sheet: Sheet, look: HomeLook) {
  sheet.oval(SUN, 196, 34, 15);
  for (const [x, y] of [[44, 34], [120, 20]] as const) {
    sheet.oval(WHITE, x, y, 9);
    sheet.oval(WHITE, x - 10, y + 4, 6);
    sheet.oval(WHITE, x + 10, y + 4, 6);
    sheet.rect(WHITE, x - 10, y + 4, 20, 6);
  }
  sheet.rect(look.roof, 0, 136, 240, 14);
}
function indoors(sheet: Sheet, look: HomeLook) {
  sheet.rect(look.shade, 0, 116, 240, 34);
  sheet.rect(WHITE, 0, 112, 240, 4);
}

const scenes = {
  house(s, look) {
    outdoors(s, look);
    s.rect(look.shade, 148, 84, 34, 52);
    s.poly(look.roof, [142, 84], [154, 68], [188, 68], [188, 84]);
    s.window(159, 96);
    s.poly(look.wall, [74, 78], [114, 44], [154, 78], [154, 136], [74, 136]);
    s.rect(look.roof, 132, 40, 10, 20);
    s.line(look.roof, 9, [66, 82], [114, 41], [162, 82]);
    s.window(84, 92, 18, 18);
    s.oval(GLASS, 114, 68, 6);
    s.door(look.door, 116, 97, 20, 39);
    s.oval(WHITE, 131, 119, 1.6);
    s.tree(34);
    s.tree(212, true);
  },
  townhomes(s, look) {
    outdoors(s, look);
    [0, 1, 2].forEach((index) => {
      const x = 48 + index * 48;
      const top = 72 - (index === 1 ? 8 : 0);
      s.poly(index === 1 ? look.wall : look.shade, [x, top], [x + 24, top - 20], [x + 48, top], [x + 48, 136], [x, 136]);
      s.line(look.roof, 7, [x - 2, top + 2], [x + 24, top - 20], [x + 50, top + 2]);
      s.window(x + 8, top + 10, 12, 14);
      s.window(x + 28, top + 10, 12, 14);
      s.door(index === 1 ? look.door : look.roof, x + 16, 106, 16, 30);
    });
    s.tree(26);
    s.tree(214, true);
  },
  apartment(s, look) {
    outdoors(s, look);
    s.rect(look.shade, 146, 66, 46, 70);
    s.rect(look.roof, 142, 60, 54, 8);
    s.rect(look.wall, 58, 42, 88, 94);
    s.rect(look.shade, 70, 24, 22, 12);
    s.rect(look.roof, 53, 35, 98, 9);
    for (const y of [54, 80]) for (const x of [68, 95, 122]) s.window(x, y);
    for (const y of [76, 100]) for (const x of [153, 173]) s.window(x, y, 12);
    for (const x of [68, 122]) s.window(x, 108);
    s.door(look.door, 92, 104, 20, 32);
    s.rect(look.roof, 87, 97, 30, 5);
    s.tree(30);
    s.tree(214, true);
  },
  entry(s, look) {
    s.rect(look.wall, 0, 0, 240, 136);
    for (let y = 14; y < 136; y += 16) s.rect(look.shade, 0, y, 240, 1.6);
    s.rect(look.roof, 0, 136, 240, 14);
    s.door(WHITE, 88, 22, 64, 114);
    s.door(look.door, 94, 28, 52, 108);
    s.oval(GLASS, 120, 56, 14);
    s.tile(WHITE, 108, 80, 24, 40, 2);
    s.tile(look.door, 110, 82, 20, 36, 2);
    s.oval(SUN, 139, 92, 2.6);
    s.tile('#f4583a', 84, 130, 72, 9, 4);
    s.tile(SUN, 166, 50, 11, 18, 2);
    s.poly(NAVY, [163, 50], [171.5, 41], [180, 50]);
    s.oval(LEAF, 50, 92, 14, 24);
    s.oval(SPROUT, 60, 98, 9, 18);
    s.poly('#ff7d5f', [36, 112], [70, 112], [65, 136], [41, 136]);
  },
  living(s, look) {
    indoors(s, look);
    s.tile(WHITE, 88, 22, 64, 40, 3);
    s.rect(look.wall, 93, 27, 54, 30);
    s.oval(SUN, 132, 38, 6);
    s.poly(LEAF, [93, 57], [110, 38], [127, 57]);
    s.tile(look.wall, 62, 74, 116, 34, 10);
    s.tile(look.shade, 52, 88, 136, 34, 10);
    s.tile(look.wall, 70, 90, 48, 20, 6);
    s.tile(look.wall, 122, 90, 48, 20, 6);
    s.tile(SUN, 80, 80, 20, 20, 4);
    s.rect(NAVY, 62, 120, 5, 10);
    s.rect(NAVY, 173, 120, 5, 10);
    s.rect(NAVY, 210, 62, 3, 68);
    s.oval(NAVY, 211.5, 131, 13, 3);
    s.poly(SUN, [202, 40], [221, 40], [229, 64], [194, 64]);
    s.oval(LEAF, 24, 92, 11, 22);
    s.poly('#ff7d5f', [12, 110], [37, 110], [33, 131], [16, 131]);
  },
  kitchen(s, look) {
    indoors(s, look);
    s.window(28, 30, 48, 38);
    s.tile(look.wall, 158, 20, 62, 34, 3);
    s.rect(WHITE, 188, 24, 1.6, 26);
    s.poly('#c4d2ea', [106, 46], [134, 46], [142, 60], [98, 60]);
    s.rect('#c4d2ea', 113, 20, 14, 26);
    s.rect(look.wall, 16, 90, 208, 46);
    s.rect(WHITE, 12, 84, 216, 7);
    for (const x of [66, 172, 198]) s.rect(look.shade, x, 91, 1.8, 45);
    s.tile(NAVY, 92, 96, 56, 36, 4);
    s.tile('#5b8cff', 98, 104, 44, 18, 3);
    for (const x of [102, 114, 126, 138]) s.oval(SUN, x, 100, 1.8);
    s.tile('#f4583a', 104, 72, 32, 12, 3);
    s.line('#f4583a', 3, [98, 76], [104, 76]);
    s.line('#8ea3c4', 3, [52, 84], [52, 74], [60, 72], [60, 77]);
    s.oval('#f4583a', 186, 79, 5);
    s.oval(SUN, 195, 79, 5);
  },
  bedroom(s, look) {
    indoors(s, look);
    s.window(28, 26, 44, 44);
    s.tile(look.roof, 88, 62, 124, 60, 8);
    s.tile(WHITE, 100, 80, 44, 24, 8);
    s.tile(WHITE, 156, 80, 44, 24, 8);
    s.tile(look.wall, 88, 98, 124, 36, 6);
    s.tile(look.door, 88, 112, 124, 14, 2);
    s.rect(NAVY, 92, 132, 6, 9);
    s.rect(NAVY, 202, 132, 6, 9);
    s.tile(look.roof, 46, 100, 32, 36, 3);
    s.oval(SUN, 62, 114, 2);
    s.rect(NAVY, 60.500, 84, 3, 16);
    s.poly(SUN, [54, 68], [70, 68], [76, 86], [48, 86]);
    s.tile(look.wall, 134, 20, 34, 28, 3);
    s.oval(WHITE, 151, 34, 7);
  },
  garden(s, look) {
    outdoors(s, look);
    s.rect(LEAF, 0, 124, 240, 26);
    s.poly('#ffefc9', [100, 150], [150, 150], [132, 124], [116, 124]);
    s.rect(look.wall, 0, 92, 74, 32);
    s.rect(look.wall, 172, 92, 68, 32);
    for (let x = 6; x < 240; x += 12) if (x < 70 || x > 170) s.rect(look.shade, x, 92, 1.8, 32);
    s.tree(24);
    s.tree(218);
    s.tree(196, true);
    for (const [x, color] of [[60, '#ff86b7'], [84, SUN], [160, '#ff8a6b'], [184, '#a384f5']] as const) {
      s.rect('#0b5e47', x - 0.8, 122, 1.8, 14);
      s.oval(color, x, 120, 5);
      s.oval(WHITE, x, 120, 1.8);
    }
    s.rect(look.roof, 98, 104, 44, 4);
    s.rect(look.roof, 98, 96, 44, 4);
    for (const x of [102, 135]) s.rect(look.roof, x, 96, 3, 28);
  },
  laundry(s, look) {
    indoors(s, look);
    s.tile(look.wall, 44, 22, 152, 30, 3);
    for (const x of [94, 144]) s.rect(WHITE, x, 25, 1.8, 24);
    for (const x of [48, 126]) {
      s.tile(WHITE, x, 66, 66, 72, 5);
      s.tile('#c4d2ea', x + 6, 71, 54, 9, 3);
      s.oval(look.door, x + 52, 75.5, 2.6);
      s.oval(look.shade, x + 33, 108, 23);
      s.oval(NAVY, x + 33, 108, 18);
      s.oval('#4cc6e4', x + 33, 112, 14, 11);
      s.oval(WHITE, x + 26, 102, 3);
    }
    s.tile(SUN, 206, 108, 26, 28, 4);
    s.oval('#ff86b7', 214, 107, 8);
    s.oval('#5b8cff', 225, 106, 7);
  },
  parking(s, look) {
    outdoors(s, look);
    s.rect('#3a465c', 0, 122, 240, 28);
    for (const x of [20, 96, 172]) s.rect(WHITE, x, 134, 40, 3);
    s.poly(look.shade, [78, 86], [96, 62], [146, 62], [170, 86]);
    s.poly(GLASS, [88, 85], [100, 67], [118, 67], [118, 85]);
    s.poly(GLASS, [123, 85], [123, 67], [142, 67], [158, 85]);
    s.tile(look.wall, 54, 84, 136, 34, 9);
    s.oval(GLASS, 183, 97, 5);
    s.tile('#f4583a', 54, 93, 7, 9, 2);
    s.rect(look.roof, 126, 96, 12, 2.4);
    for (const x of [86, 158]) {
      s.oval(NAVY, x, 118, 14);
      s.oval('#c4d2ea', x, 118, 6.5);
    }
    s.tree(28);
    s.tree(216, true);
  },
  repair(s, look) {
    s.oval(look.wall, 120, 78, 84, 64);
    s.oval(WHITE, 34, 40, 4);
    s.oval(look.door, 212, 46, 5);
    s.oval(look.shade, 204, 116, 4);
    s.rect('#0797ba', 114, 34, 10, 36);
    s.rect('#c4d2ea', 117.5, 60, 3, 28);
    s.line('#5b8cff', 11, [88, 44], [100, 92]);
    s.oval('#245bea', 85, 34, 17);
    s.poly(look.wall, [78, 14], [92, 14], [90, 33], [81, 33]);
    s.line('#a4531a', 9, [152, 40], [144, 92]);
    s.poly(NAVY, [132, 26], [170, 30], [176, 42], [131, 40]);
    s.line(NAVY, 7, [98, 84], [98, 70], [142, 70], [142, 84]);
    s.tile('#f4583a', 58, 80, 124, 56, 8);
    s.tile('#ff7d5f', 58, 80, 124, 22, 8);
    s.tile(SUN, 109, 92, 22, 20, 4);
    s.oval('#a4531a', 120, 102, 3);
  },
} satisfies Record<string, (sheet: Sheet, look: HomeLook) => void>;
export type SceneName = keyof typeof scenes;
export const SCENES = Object.keys(scenes) as SceneName[];

/** A sign for the sample company: a white house on a green tile. */
export function signPng(): Uint8Array {
  const sheet = new Sheet();
  sheet.rect(WHITE, 0, 0, 240, 150);
  sheet.tile('#0f7a5f', 70, 25, 100, 100, 24);
  sheet.line(WHITE, 9, [94, 74], [120, 51], [146, 74]);
  sheet.rect(WHITE, 101, 73, 38, 30);
  sheet.poly(WHITE, [101, 74], [120, 57], [139, 74]);
  sheet.rect('#ffc64d', 114, 84, 12, 19);
  return sheet.png();
}

/** An original drawing for the demo gallery, always the same for a scene and hue. The caption
 *  lives in the app, not the pixels. */
export function picturePng(scene: SceneName, hue: Hue): Uint8Array {
  const sheet = new Sheet();
  const look = HOME_LOOKS[hue];
  sheet.rect(look.sky, 0, 0, 240, 150);
  scenes[scene](sheet, look);
  return sheet.png();
}
