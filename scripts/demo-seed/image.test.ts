import { describe, expect, it } from 'vitest';
import { HUES } from '../../src/components/art/hues';
import { picturePng, SCENES } from './image';

describe('demo gallery pictures', () => {
  it('draws every scene as a small PNG, the same each time', () => {
    const seen = new Set<string>();
    for (const scene of SCENES) {
      const picture = picturePng(scene, 'coral');
      expect(Array.from(picture.slice(0, 8))).toEqual([137, 80, 78, 71, 13, 10, 26, 10]);
      expect(picture.byteLength).toBeGreaterThan(1_500);
      expect(picture.byteLength).toBeLessThan(40_000);
      seen.add(Buffer.from(picture).toString('base64'));
    }
    expect(seen.size).toBe(SCENES.length);
    expect(picturePng('house', 'mint')).toEqual(picturePng('house', 'mint'));
  });

  it('paints a scene in the hue it is given', () => {
    expect(new Set(HUES.map((hue) => Buffer.from(picturePng('house', hue)).toString('base64'))).size)
      .toBe(HUES.length);
  });
});
