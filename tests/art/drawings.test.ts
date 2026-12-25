// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { celebrate } from '@/components/art/celebrate';
import { homeKind } from '@/components/art/HomeArt';

const motion = (allowed: boolean) =>
  vi.stubGlobal('matchMedia', () => ({ matches: allowed }) as MediaQueryList);
const pen = new Proxy({}, { get: () => () => undefined, set: () => true });
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('celebrates without getting in the way, and clears up after itself', () => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'performance'] });
  motion(true);
  celebrate();
  const canvas = document.querySelector('canvas')!;
  expect(canvas.getAttribute('aria-hidden')).toBe('true');
  expect(canvas.style.pointerEvents).toBe('none');
  vi.advanceTimersByTime(3000);
  expect(document.querySelector('canvas')).toBeNull();
  vi.useRealTimers();
});

it('stays still for someone who asked for less motion', () => {
  motion(false);
  celebrate();
  expect(document.querySelector('canvas')).toBeNull();
});

it('chooses a cover from the shape of a property', () => {
  expect([1, 3, 12].map((homes) => homeKind(homes))).toEqual(['house', 'townhomes', 'apartment']);
});
