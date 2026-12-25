/** Every hue has a solid, a tint and an ink that reads on white and on its tint (globals.css). */
export const HUES = ['blue', 'coral', 'mint', 'grape', 'sun'] as const;
export type Hue = (typeof HUES)[number];
