import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { HUES } from '@/components/art/hues';

const css = readFileSync(resolve(import.meta.dirname, '../../src/styles/globals.css'), 'utf8');
const tokens = new Map(
  Array.from(
    css.matchAll(/--([\w-]+):\s*(#[\da-f]{6}|var\(--[\w-]+\));/gi),
    ([, key, value]) => [key, value] as const,
  ),
);

/** Resolve the shared palette's solid colours and aliases before computing relative luminance. */
function luminance(name: string): number {
  const value = tokens.get(name);
  if (!value) throw new Error(`Missing colour token --${name}`);
  if (value.startsWith('var(')) return luminance(value.slice(6, -1));
  const [r, g, b] = [1, 3, 5].map((offset) => {
    const c = parseInt(value.slice(offset, offset + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string) {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

describe('shared palette', () => {
  it.each([
    ['design-surface', 'design-primary'],
    ['design-primary', 'rr-primary-tint'],
    ['design-primary', 'design-background'],
    ['design-muted', 'design-background'],
    ['design-accent', 'rr-primary-tint'],
    ['rr-sky', 'rr-hero'],
    ['rr-hero-muted', 'rr-hero'],
    ['rr-ok', 'rr-ok-bg'],
    ['rr-warn', 'rr-warn-bg'],
    ['design-danger', 'rr-bad-bg'],
    ['chart-axis', 'design-surface'],
    ...HUES.flatMap((hue) => [
      [`hue-${hue}-ink`, `hue-${hue}-tint`],
      ['design-muted', `hue-${hue}-tint`],
      // Initials and icons sit on the solid in white; on yellow they are brown.
      ...(hue === 'sun' ? [] : [['design-surface', `hue-${hue}`]]),
    ]),
  ])('keeps %s text readable on %s', (ink, surface) => {
    expect(contrast(ink, surface)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([
    ['rr-border-strong', 'design-surface'],
    ['rr-hero-track', 'rr-hero'],
    ['rr-sky', 'rr-hero-track'],
    ['chart-target', 'chart-1'],
    ['chart-1', 'design-surface'],
    ['chart-2', 'design-surface'],
    ['chart-3', 'design-surface'],
    ['chart-4', 'design-surface'],
  ])('keeps %s distinguishable from %s', (mark, surface) => {
    expect(contrast(mark, surface)).toBeGreaterThanOrEqual(3);
  });
});
