// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { Fold } from '@/app/(tenant)/_components/Fold';
import { Photo } from '@/app/(tenant)/_components/Photo';
import { browserParts } from '../lease-editor/fixture';

beforeEach(browserParts);
afterEach(() => {
  cleanup();
  window.location.hash = '';
});

it('opens a photo large, and says so when it cannot be shown', async () => {
  const src = '/api/files/own-photo/preview';
  render(<Photo src={src} alt="Kitchen sink, photo 1" />);
  const thumbnail = screen.getByRole('button', { name: 'View Kitchen sink, photo 1' });
  expect(within(thumbnail).getByRole('img').getAttribute('src')).toBe(src);
  await userEvent.click(thumbnail);
  const large = screen.getByRole('dialog', { name: 'Kitchen sink, photo 1' });
  expect(large.querySelector('img')?.getAttribute('src')).toBe(src);
  await userEvent.click(within(large).getByRole('button', { name: 'Close' }));
  fireEvent.error(within(thumbnail).getByRole('img'));
  expect(
    screen.getByRole('img', { name: 'Kitchen sink, photo 1 — photo unavailable' }).textContent,
  ).toBe('Photo unavailable');
  expect(screen.queryByRole('button', { name: /^View/ })).toBeNull();
});

it('opens a finished repair that a link names, and leaves the others closed', () => {
  window.location.hash = '#request-sink';
  render(
    <>
      <Fold id="request-sink" name="Kitchen sink" says="May 2">
        Fixed
      </Fold>
      <Fold id="request-fan" name="Bathroom fan" says="April 9">
        Replaced
      </Fold>
    </>,
  );
  const [sink, fan] = document.querySelectorAll('details');
  expect(sink.open).toBe(true);
  expect(fan.open).toBe(false);
});
