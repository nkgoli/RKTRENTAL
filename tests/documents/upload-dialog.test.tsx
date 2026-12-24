// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const router = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => router }));

import { UploadDialog } from '@/app/(manager)/documents/UploadDialog';

beforeEach(() => {
  vi.resetAllMocks();
  router.replace.mockImplementation((url: string) => window.history.replaceState(null, '', url));
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

const dialog = () => screen.queryByRole('dialog', { name: 'Upload files' });
const close = () => userEvent.click(screen.getByRole('button', { name: 'Close' }));

it('opens with the address, and reads the list again once the address is back', async () => {
  window.history.replaceState(null, '', '/documents?kind=NOTICE#upload');
  render(<UploadDialog>Files</UploadDialog>);
  expect(dialog()).toBeTruthy();
  await close();
  expect(dialog()).toBeNull();
  expect(router.replace).toHaveBeenCalledExactlyOnceWith('/documents?kind=NOTICE', {
    scroll: false,
  });
  await waitFor(() => expect(router.refresh).toHaveBeenCalledOnce());
  expect(router.replace.mock.invocationCallOrder[0]).toBeLessThan(
    router.refresh.mock.invocationCallOrder[0],
  );

  // The same link opens it again.
  window.location.hash = '#upload';
  await waitFor(() => expect(dialog()).toBeTruthy());
  await close();
  await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(2));
});

it('opens although the router puts the address back at that moment', async () => {
  window.history.replaceState(null, '', '/documents');
  render(<UploadDialog>Files</UploadDialog>);
  // The browser only says that the address has changed a moment later.
  window.location.hash = '#upload';
  window.history.replaceState(null, '', '/documents');
  await waitFor(() => expect(dialog()).toBeTruthy());
});

it('stays closed without it', () => {
  window.history.replaceState(null, '', '/documents');
  render(<UploadDialog>Files</UploadDialog>);
  expect(dialog()).toBeNull();
  expect(router.refresh).not.toHaveBeenCalled();
});
