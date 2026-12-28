// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ refresh: vi.fn(), save: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/app/(manager)/properties/home-actions', () => ({ saveFactsAction: mocks.save }));

import { ToastProvider } from '@/components/ui';
import { FactsCard } from '@/components/workspace/Facts';
import type { UnitInput } from '@/lib/properties/validation';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

beforeEach(() => {
  browserParts();
  mocks.save.mockResolvedValue({ saved: true });
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const facts: UnitInput = {
  ...{ number: '4B', bedrooms: 2, bathrooms: 1.5, squareFeet: 1250, floor: 4 },
  ...{ listedRent: 1850, marketRent: 1912.5, amenities: ['Dishwasher', 'Garage'] },
  ...{ hasBalconyPatio: true, status: 'VACANT' },
};
const show = (change: Partial<UnitInput> = {}, how: { rents?: boolean; edits?: boolean } = {}) =>
  render(
    <ToastProvider>
      <FactsCard unitId="u1" facts={{ ...facts, ...change }} {...how} />
    </ToastProvider>,
  );
const card = () =>
  [...document.querySelectorAll('#unit-facts dt')].map((what) => [
    what.textContent,
    [...what.nextElementSibling!.childNodes].map(({ textContent }) => textContent).join(', '),
  ]);
const dialog = () => screen.getByRole<HTMLDialogElement>('dialog');
const field = (name: string) => within(dialog()).getByLabelText<HTMLInputElement>(name);
const fields = () =>
  [...dialog().querySelectorAll<HTMLInputElement>('.field-label, .check')].map(
    ({ textContent }) => textContent,
  );
/** What went out with the last save. */
const sent = () => Object.fromEntries(mocks.save.mock.lastCall![1] as FormData);

describe('what a home is like', () => {
  it('stands on its page', () => {
    show();
    expect(card()).toEqual([
      ['Bedrooms', '2'],
      ['Bathrooms', '1.5'],
      ['Size', '1,250 sqft'],
      ['Floor', '4'],
      ['Asking rent', '$1,850'],
      ['Market rent', '$1,912.50'],
      ['Amenities', 'Dishwasher, Garage, Balcony or patio'],
    ]);
    cleanup();
    const nothing = { bedrooms: null, bathrooms: null, squareFeet: null, floor: null };
    const no = { listedRent: null, marketRent: null, amenities: [], hasBalconyPatio: false };
    show({ ...nothing, ...no });
    expect(card().map(([, value]) => value)).toEqual(Array(7).fill('—'));
    // None is not the same as nobody said.
    cleanup();
    show({ bedrooms: 0, floor: 0, amenities: ['Balcony or patio'] });
    expect(card().at(-1)).toEqual(['Amenities', 'Balcony or patio']);
    expect(card().slice(0, 4)).toEqual([
      ['Bedrooms', '0'],
      ['Bathrooms', '1.5'],
      ['Size', '1,250 sqft'],
      ['Floor', '0'],
    ]);
  });

  it('is without the rents, and only to read, for whoever has other work', () => {
    show({}, { rents: false, edits: false });
    expect(card().map(([what]) => what)).toEqual([
      ...['Bedrooms', 'Bathrooms', 'Size', 'Floor', 'Amenities'],
    ]);
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('is put right in a dialog that begins with what is written down', async () => {
    show();
    await pressButton('Edit unit');
    expect(dialog().querySelector('h2')!.textContent).toBe('Edit unit');
    expect(fields()).toEqual([
      ...['Unit number', 'Status', 'Bedrooms', 'Bathrooms', 'Size (sq ft)', 'Floor'],
      ...['Asking rent', 'Market rent', 'Amenities', 'Balcony or patio'],
    ]);
    expect(Object.fromEntries(new FormData(dialog().querySelector('form')!))).toEqual({
      ...{ number: '4B', status: 'VACANT', bedrooms: '2', bathrooms: '1.5', squareFeet: '1250' },
      ...{ floor: '4', listedRent: '1,850', marketRent: '1,912.50' },
      ...{ amenities: 'Dishwasher, Garage', hasBalconyPatio: 'on' },
    });

    // Nothing is kept of what was typed when it is called off.
    await userEvent.clear(field('Bedrooms'));
    await userEvent.type(field('Bedrooms'), '3');
    await pressButton('Cancel', dialog());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.save).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit unit' }));
    await pressButton('Edit unit');
    expect(field('Bedrooms').value).toBe('2');

    await userEvent.clear(field('Asking rent'));
    await userEvent.type(field('Asking rent'), '$1,950');
    await userEvent.click(field('Balcony or patio'));
    await pressButton('Save', dialog());
    await screen.findByText('Unit saved');
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.lastCall![0]).toBe('u1');
    expect(sent()).toMatchObject({ number: '4B', listedRent: '$1,950', status: 'VACANT' });
    expect(sent()).not.toHaveProperty('hasBalconyPatio');
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit unit' }));
  });

  it('asks nothing that somebody else decides: a lease its status, a house its number', async () => {
    show({ status: null });
    await pressButton('Edit unit');
    expect(fields().slice(0, 2)).toEqual(['Unit number', 'Bedrooms']);
    cleanup();
    show({ number: null });
    expect(screen.getByRole('heading', { name: 'Home facts' })).toBeTruthy();
    await pressButton('Edit home');
    expect(dialog().querySelector('h2')!.textContent).toBe('Edit home');
    expect(fields().slice(0, 2)).toEqual(['Status', 'Bedrooms']);
    await pressButton('Save', dialog());
    await screen.findByText('Home saved');
    expect(sent()).not.toHaveProperty('number');
  });

  it('stays open with what was typed when it is refused, and says why', async () => {
    mocks.save.mockResolvedValueOnce({
      problems: { bathrooms: 'Bathrooms must be a number like 1 or 1.5' },
    });
    mocks.save.mockResolvedValueOnce({ problems: {}, message: 'This unit is gone.' });
    mocks.save.mockRejectedValueOnce(new Error('offline'));
    show();
    await pressButton('Edit unit');
    await userEvent.clear(field('Floor'));
    await userEvent.type(field('Floor'), '9');
    await pressButton('Save', dialog());
    await within(dialog()).findByText('Bathrooms must be a number like 1 or 1.5');
    expect(field('Bathrooms').getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(field('Bathrooms'));
    expect(field('Floor').value).toBe('9');

    await pressButton('Save', dialog());
    await within(dialog()).findByText('This unit is gone.');
    expect(field('Bathrooms').getAttribute('aria-invalid')).toBeNull();
    await pressButton('Save', dialog());
    await within(dialog()).findByText('The unit could not be saved. Try again.');
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(field('Floor').value).toBe('9');
  });
});
