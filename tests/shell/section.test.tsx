// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSection } from '@/components/shell/section';

const shown = vi.fn();
const arrive = async (id: string) => {
  const section = document.createElement('section');
  section.id = id;
  await act(async () => void document.body.append(section));
};
const open = (path: string) => window.history.replaceState(null, '', path);

beforeEach(() => {
  Element.prototype.scrollIntoView = function () {
    shown(this.id);
  };
});
afterEach(() => {
  cleanup();
  shown.mockReset();
  document.body.replaceChildren();
  open('/');
});

it('goes to a part of the page that is there', async () => {
  await arrive('expenses');
  open('/returns#expenses');
  renderHook(() => useSection('/returns'));
  expect(shown.mock.calls).toEqual([['expenses']]);
});

it('goes to a part that comes later, once', async () => {
  open('/integrations#screening');
  renderHook(() => useSection('/integrations'));
  await arrive('payments');
  expect(shown).not.toHaveBeenCalled();
  await arrive('screening');
  await arrive('comps');
  expect(shown.mock.calls).toEqual([['screening']]);
});

it('waits until the part has taken its place', async () => {
  open('/returns#expenses');
  const arriving = document.createElement('div');
  arriving.hidden = true;
  document.body.append(arriving);
  renderHook(() => useSection('/returns'));
  const section = document.createElement('section');
  section.id = 'expenses';
  await act(async () => void arriving.append(section));
  expect(shown).not.toHaveBeenCalled();
  await act(async () => void document.body.append(section));
  expect(shown.mock.calls).toEqual([['expenses']]);
});

it('stays where somebody has scrolled to by then', async () => {
  open('/integrations#screening');
  renderHook(() => useSection('/integrations'));
  window.dispatchEvent(new Event('wheel'));
  await arrive('screening');
  expect(shown).not.toHaveBeenCalled();
});

it('forgets the part once another page is open', async () => {
  open('/integrations#screening');
  const { rerender } = renderHook(({ path }) => useSection(path), {
    initialProps: { path: '/integrations' },
  });
  open('/tenants');
  rerender({ path: '/tenants' });
  await arrive('screening');
  expect(shown).not.toHaveBeenCalled();
});
