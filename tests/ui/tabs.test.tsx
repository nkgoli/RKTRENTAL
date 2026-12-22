// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { Tabs } from '@/components/ui/Tabs';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('centres the active tab in its strip without scrolling the page', () => {
  const intoView = vi.fn();
  Element.prototype.scrollIntoView = intoView;
  const box = (left: number, width: number) => ({ left, width }) as DOMRect;
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return this.tagName === 'NAV' ? box(16, 300) : box(400, 100);
  });
  render(
    <Tabs
      items={[
        { label: 'All', href: '/a' },
        { label: 'Ready', href: '/b', active: true },
      ]}
    />,
  );
  // The tab's middle (450) comes to the strip's middle (166).
  expect(screen.getByRole('navigation').scrollLeft).toBe(284);
  expect(intoView).not.toHaveBeenCalled();
});
