import type { Hue } from '@/components/art/hues';
import type { GlyphName } from './icons';

/** Each step in the colour its fields have in the lease: dates grape, money mint, people pink, the
    home aqua. */
export const STEP_LOOKS: readonly { icon: GlyphName; hue: Hue }[] = [
  { icon: 'calendar', hue: 'grape' },
  { icon: 'cash', hue: 'mint' },
  { icon: 'people', hue: 'pink' },
  { icon: 'home', hue: 'aqua' },
  { icon: 'doc', hue: 'blue' },
  { icon: 'flag', hue: 'sun' },
];
