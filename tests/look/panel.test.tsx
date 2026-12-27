// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MoreMenu, Panel } from '@/components/look/Panel';
import { ToastProvider } from '@/components/ui';

let phone = true;
beforeEach(() => {
  phone = true;
  window.matchMedia = vi.fn((query: string) => ({
    matches: query === '(max-width: 900px)' && phone,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
});
afterEach(cleanup);

const place = (open: boolean, close = vi.fn()) => (
  <ToastProvider>
    <header>Bar</header>
    <main>
      <div>Place</div>
      {open && (
        <Panel label="Maple Court" close={close}>
          <button type="button">Add</button>
        </Panel>
      )}
    </main>
    <nav>Tabs</nav>
  </ToastProvider>
);
const reach = () =>
  Object.fromEntries(
    [...document.querySelectorAll('header, main > div, nav, [data-toasts], aside')].map((one) => [
      one.textContent || one.className,
      !one.closest('[inert]'),
    ]),
  );

it('covers the place on a phone, but not the messages', () => {
  const { rerender } = render(place(true));
  expect(reach()).toEqual({ Bar: false, Place: false, Add: true, Tabs: false, toaster: true });
  expect(document.documentElement.style.overflow).toBe('hidden');
  rerender(place(false));
  expect(reach()).toEqual({ Bar: true, Place: true, Tabs: true, toaster: true });
  expect(document.documentElement.style.overflow).toBe('');
});

it('stands beside the place on a larger screen', () => {
  phone = false;
  render(place(true));
  expect(Object.values(reach())).not.toContain(false);
});

it('is closed by Escape, unless something in it took the key', () => {
  const close = vi.fn();
  render(place(true, close));
  const button = screen.getByRole('button', { name: 'Add' });
  button.addEventListener('keydown', (event) => event.preventDefault(), { once: true });
  fireEvent.keyDown(button, { key: 'Escape' });
  expect(close).not.toHaveBeenCalled();
  fireEvent.keyDown(button, { key: 'Escape' });
  expect(close).toHaveBeenCalledOnce();
});

it('has a menu that closes once something in it was pressed, or was not wanted', async () => {
  const act = vi.fn();
  render(
    <>
      <MoreMenu label="More about 1A" className="here">
        <li>
          <button type="button" onClick={act}>
            Invite
          </button>
        </li>
      </MoreMenu>
      <button type="button">Next</button>
    </>,
  );
  const menu = document.querySelector('details')!;
  const dots = screen.getByLabelText('More about 1A');
  expect(menu.classList).toContain('here');
  await userEvent.click(dots);
  expect(menu.open).toBe(true);
  await userEvent.click(screen.getByRole('button', { name: 'Invite' }));
  expect(act).toHaveBeenCalledOnce();
  expect(menu.open).toBe(false);
  expect(document.activeElement).toBe(dots);

  await userEvent.click(dots);
  await userEvent.keyboard('{Escape}');
  expect(menu.open).toBe(false);
  await userEvent.click(dots);
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
  expect(menu.open).toBe(false);
});

it('has a menu that leaves the focus where what was pressed has put it', async () => {
  render(
    <>
      <MoreMenu>
        <li>
          <button type="button" onClick={() => screen.getByLabelText('Starts').focus()}>
            Print
          </button>
        </li>
      </MoreMenu>
      <input aria-label="Starts" />
    </>,
  );
  await userEvent.click(screen.getByLabelText('More'));
  await userEvent.click(screen.getByRole('button', { name: 'Print' }));
  expect(document.activeElement).toBe(screen.getByLabelText('Starts'));
  expect(document.querySelector('details')!.open).toBe(false);
});
