/** The colors the sample pictures are painted in. */
export const HUES = ['blue', 'coral', 'mint', 'grape', 'sun', 'pink', 'aqua'] as const;
export type Hue = (typeof HUES)[number];

/** A stable number for a seed, spread well even for short seeds such as initials. */
function hashOf(seed: string): number {
  let hash = 0;
  for (const letter of seed.trim().toLowerCase()) hash = (hash * 31 + letter.charCodeAt(0)) >>> 0;
  hash = (hash ^ (hash >>> 13)) >>> 0;
  return hash + (hash >>> 3);
}

/** The same thing always gets the same hue, so all pictures of a property go together. */
export const hueOf = (seed: string): Hue => HUES[hashOf(seed) % HUES.length]!;

/** One home is a house, a few are townhomes and six or more a building. */
export const homeKind = (units: number) =>
  units <= 1 ? 'house' : units < 6 ? 'townhomes' : 'apartment';

export type HomeLook = { wall: string; shade: string; roof: string; door: string; sky: string };

/** What each hue looks like as a house: wall, shaded wall, roof, door and the sky behind it. */
export const HOME_LOOKS: Record<Hue, HomeLook> = {
  blue: { wall: '#5b8cff', shade: '#3b6df0', roof: '#133481', door: '#ffc64d', sky: '#d6e5ff' },
  coral: { wall: '#ff8a6b', shade: '#f4684a', roof: '#a4311a', door: '#133481', sky: '#ffe1d8' },
  mint: { wall: '#3fcf9f', shade: '#1cb382', roof: '#0b5e47', door: '#ff8a6b', sky: '#d3f5e7' },
  grape: { wall: '#a384f5', shade: '#8560e8', roof: '#46299b', door: '#ffc64d', sky: '#e7dfff' },
  sun: { wall: '#ffc64d', shade: '#f7ae1e', roof: '#a4531a', door: '#245bea', sky: '#ffefc9' },
  pink: { wall: '#ff86b7', shade: '#f0629d', roof: '#8f1f57', door: '#133481', sky: '#ffdfec' },
  aqua: { wall: '#4cc6e4', shade: '#22a9cc', roof: '#0b566d', door: '#ff8a6b', sky: '#d4f2fa' },
};
