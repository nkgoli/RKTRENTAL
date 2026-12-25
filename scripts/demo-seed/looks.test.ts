import { describe, expect, it } from 'vitest';
import { homeKind, HUES, hueOf } from './looks';

const ids = Array.from({ length: 2_000 }, (_, n) => `cmx${(n * 7_919).toString(36)}zbt${n}`);

describe('the colors of the sample pictures', () => {
  it('gives every seed one of the hues, and the same one each time', () => {
    for (const seed of [...ids, '', '?', 'é', 'demo-property-cedar', 'SAM CASTILLO']) {
      expect(HUES).toContain(hueOf(seed));
      expect(hueOf(seed)).toBe(hueOf(seed));
    }
    expect(hueOf(' sam castillo ')).toBe(hueOf('Sam Castillo'));
  });

  it('spreads ids and initials over all the hues', () => {
    const letters = 'ABCDEFGHJKLMNPRST';
    const initials = [...letters].flatMap((a) => [...letters].map((b) => a + b));
    for (const seeds of [ids, initials]) {
      const counts = HUES.map((hue) => seeds.filter((seed) => hueOf(seed) === hue).length);
      for (const count of counts) {
        expect(count).toBeGreaterThan(seeds.length / HUES.length / 2);
        expect(count).toBeLessThan((seeds.length / HUES.length) * 1.7);
      }
    }
  });

  it('draws a property by how many homes it has', () => {
    expect([1, 3, 12].map((homes) => homeKind(homes))).toEqual(['house', 'townhomes', 'apartment']);
  });
});
