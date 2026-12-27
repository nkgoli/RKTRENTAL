// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Finder } from '@/components/shell/Finder';
import type { Found } from '@/lib/find/search';

const NOTHING: Found = { people: [], homes: [], files: [], one: null };
const hit = (title: string, href: string, more: Partial<Found['people'][number]> = {}) => ({
  key: href,
  no: '',
  mark: 'plain' as const,
  icon: 'user' as const,
  title,
  sub: '',
  href,
  ...more,
});
const ask = vi.fn();
const close = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  const modal = HTMLDialogElement.prototype;
  modal.showModal = function () {
    this.open = true;
  };
  modal.close = function () {
    this.open = false;
  };
  ask.mockResolvedValue(NOTHING);
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    const found = await ask(JSON.parse(String(init.body)).q);
    return { ok: true, status: 200, json: async () => found };
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const field = () => screen.getByRole('searchbox', { name: 'Find a person, home or file' });
async function type(text: string) {
  fireEvent.change(field(), { target: { value: text } });
  await act(() => vi.advanceTimersByTimeAsync(200));
}
const groups = () =>
  Object.fromEntries(
    screen.getAllByRole('region').map((group) => [
      group.getAttribute('aria-label'),
      within(group)
        .getAllByRole('link')
        .map((link) => link.getAttribute('href')),
    ]),
  );

it('shows every page before anything is typed, each once', () => {
  render(<Finder close={close} />);
  const { 'Go to': pages } = groups();
  expect(pages).toContain('/leases/templates');
  expect(pages).toContain('/integrations');
  expect(pages).not.toContain('/rent-comps');
  expect(new Set(pages).size).toBe(pages.length);
  expect(ask).not.toHaveBeenCalled();
});

it('finds people, homes and files, and what can be added to the home that is meant', async () => {
  ask.mockResolvedValue({
    people: [hit('Alex Rivera', '/properties?home=u1', { no: '2A', mark: 'late' })],
    homes: [hit('Maple Court 2A', '/properties?home=u1')],
    files: [hit('Alex lease.pdf', '/api/files/f1/preview', { tab: true })],
    one: { id: 'u1', name: 'Maple Court 2A', lives: true },
  });
  render(<Finder close={close} />);
  await type(' alex ');
  expect(ask).toHaveBeenCalledExactlyOnceWith('alex');
  expect(groups()).toEqual({
    People: ['/properties?home=u1'],
    Homes: ['/properties?home=u1'],
    Files: ['/api/files/f1/preview'],
    Add: ['/properties?home=u1&form=payment', '/properties?home=u1&form=repair&look=repairs'],
  });
  expect(screen.getByRole('link', { name: /Alex lease/ }).getAttribute('target')).toBe('_blank');
  expect(screen.getByRole('status').textContent).toBe('5 found');
});

it('offers no payment where nobody lives', async () => {
  ask.mockResolvedValue({
    ...NOTHING,
    homes: [hit('Maple Court 3B', '/properties?home=u2')],
    one: { id: 'u2', name: 'Maple Court 3B', lives: false },
  });
  render(<Finder close={close} />);
  await type('3b');
  expect(groups().Add).toEqual(['/properties?home=u2&form=repair&look=repairs']);
});

it.each([
  ['people', ['/tenants', '/team', '/owners']],
  ['templates', ['/leases/templates']],
  ['house rules', ['/leases/rules']],
  ['regulations', ['/leases/rules']],
  ['rent roll', ['/payments']],
  ['late fees', ['/payments/settings']],
  ['maintenance', ['/maintenance']],
  ['  LEASE  templ', ['/leases/templates']],
])('knows the pages by other words too: "%s"', async (typed, pages) => {
  render(<Finder close={close} />);
  await type(typed);
  expect(groups()['Go to']).toEqual(pages);
});

it('waits until somebody stops typing, and never shows an old answer', async () => {
  let first!: (found: Found) => void;
  ask.mockImplementation((q: string) =>
    q === 'al'
      ? new Promise((resolve) => (first = resolve))
      : Promise.resolve({ ...NOTHING, people: [hit('Alba Reyes', '/tenants/alba')] }),
  );
  render(<Finder close={close} />);
  fireEvent.change(field(), { target: { value: 'a' } });
  await type('al');
  await type('alba');
  expect(ask.mock.calls.flat()).toEqual(['al', 'alba']);
  first({ ...NOTHING, people: [hit('Alex Rivera', '/tenants/alex')] });
  await act(() => vi.advanceTimersByTimeAsync(200));
  expect(groups().People).toEqual(['/tenants/alba']);
});

it('says when there is nothing, and when it could not look', async () => {
  render(<Finder close={close} />);
  await type('zzz');
  expect(screen.getByRole('status').textContent).toBe('Nothing found');
  ask.mockRejectedValue(new Error('offline'));
  await type('zzzz');
  expect(screen.getByRole('status').textContent).toBe('The search did not answer. Try again.');
  await type('');
  expect(screen.getByRole('status').textContent).toBe('');
});

it('works with the keyboard alone', async () => {
  const people = ['alex', 'alba'].map((name) => hit(name, `/tenants/${name}`));
  ask.mockResolvedValue({ ...NOTHING, people });
  render(<Finder close={close} />);
  const opened: string[] = [];
  document.addEventListener(
    'click',
    (event) => {
      event.preventDefault();
      opened.push((event.target as Element).closest('a')!.getAttribute('href')!);
    },
    { once: true },
  );
  // Nothing was asked for yet.
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(opened).toEqual([]);
  await type('al');
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(opened).toEqual(['/tenants/alex']);
  field().focus();
  fireEvent.keyDown(field(), { key: 'ArrowDown' });
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
  expect(document.activeElement!.getAttribute('href')).toBe('/tenants/alba');
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(field());
});

it('closes where the page opens what was found in place', async () => {
  ask.mockResolvedValue({ ...NOTHING, homes: [hit('Maple Court 2A', '/properties?home=u1')] });
  render(<Finder close={close} />);
  await type('2a');
  const page = (event: Event) => event.preventDefault();
  window.addEventListener('rr:go', page);
  expect(fireEvent.click(screen.getByRole('link', { name: /2A/ }))).toBe(false);
  window.removeEventListener('rr:go', page);
  expect(close).toHaveBeenCalledOnce();
});
