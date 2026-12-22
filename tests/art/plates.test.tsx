// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { celebrate } from '@/components/art/celebrate';
import { fieldHue, HUES } from '@/components/art/hues';
import { plateHue, StatePlate } from '@/components/art/StatePlate';
import { LEASE_FIELDS } from '@/lib/lease-create/fields';
import { STATE_CODES, STATE_NAMES } from '@/lib/lease-create/us-states';

it('has a plate for every state and one for a lease that suits any state', () => {
  for (const code of STATE_CODES) {
    const plate = renderToStaticMarkup(<StatePlate state={code} />);
    expect(plate).toContain(`>${code}</text>`);
    expect(plate).toContain(STATE_NAMES[code].toUpperCase());
    expect(HUES).toContain(plateHue(code));
  }
  const any = renderToStaticMarkup(<StatePlate state={null} />);
  expect(any).toContain('>USA</text>');
  expect(any).toContain('ANY STATE');
});

it('leaves the name off a small plate', () => {
  const plate = renderToStaticMarkup(<StatePlate state="TX" plain />);
  expect(plate).toContain('>TX</text>');
  expect(plate).not.toContain('TEXAS');
});

it('colours a lease field by what it is about', () => {
  expect(fieldHue('tenant_names')).toBe('pink');
  expect(fieldHue('start_date')).toBe('grape');
  expect(fieldHue('monthly_rent')).toBe('mint');
  expect(fieldHue('property_address')).toBe('coral');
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
