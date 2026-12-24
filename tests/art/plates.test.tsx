// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { celebrate } from '@/components/art/celebrate';
import { fieldHue, HUES } from '@/components/art/hues';
import { homeKind } from '@/components/art/HomeArt';
import { plateHue, StatePlate } from '@/components/art/StatePlate';
import { LEASE_FIELDS } from '@/lib/lease-create/fields';
import { STATE_CODES } from '@/lib/lease-create/us-states';

it('has a plate for every state and one for a lease that suits any state', () => {
  for (const code of STATE_CODES) {
    expect(renderToStaticMarkup(<StatePlate state={code} />)).toContain(`>${code}</text>`);
    expect(HUES).toContain(plateHue(code));
  }
  expect(renderToStaticMarkup(<StatePlate state={null} />)).toContain('>US</text>');
});

it('colours a lease field by what it is about', () => {
  expect(fieldHue('tenant_names')).toBe('pink');
  expect(fieldHue('start_date')).toBe('grape');
  expect(fieldHue('monthly_rent')).toBe('mint');
  expect(fieldHue('property_address')).toBe('aqua');
  expect(fieldHue('our_own_field')).toBe('blue');
  for (const { key } of LEASE_FIELDS) expect(HUES).toContain(fieldHue(key));
});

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
