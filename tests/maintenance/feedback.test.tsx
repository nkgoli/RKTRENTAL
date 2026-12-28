// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
import { EditorPhoto } from '@/components/maintenance/EditorPhoto';
import { OperationsError } from '@/components/maintenance/OperationsError';
import { ToastProvider } from '@/components/ui';
import { FREE } from '@/lib/storage/acts';
import { browserParts } from '../lease-editor/fixture';
beforeEach(browserParts);
afterEach(cleanup);

describe('maintenance recovery', () => {
  it('replaces a failed image with useful copy while keeping file actions', () => {
    const photo = {
      createdAt: '2026-12-20T15:00:00.000Z',
      file: {
        ...{ id: 'photo-1', name: 'IMG_1.heic', kind: 'PHOTO', mimeType: 'image/heic' },
        ...{ caption: 'Under the sink', place: 'unit:4b', acts: { ...FREE, ofRepair: true } },
      },
    };
    render(
      <ToastProvider>
        <EditorPhoto photo={photo} />
      </ToastProvider>,
    );
    const preview = screen.getByRole('button', { name: 'Preview Under the sink' });
    fireEvent.error(preview.querySelector('img')!);
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Preview unavailable · Open for download · Under the sink',
      }),
    );
    expect(screen.getByRole('dialog', { name: 'Under the sink' })).toBeTruthy();
    expect(screen.getByText(/^Photo preview unavailable\./)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Download original' }).getAttribute('href')).toBe(
      '/api/files/photo-1/download',
    );
    expect(screen.getByRole('button', { name: 'More for Under the sink' })).toBeTruthy();
  });
  it('offers retry and a list destination for route failures', () => {
    const reset = vi.fn();
    render(<OperationsError reset={reset} area="files" />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledOnce();
    expect(screen.getByRole('link', { name: 'Open all files' }).getAttribute('href')).toBe(
      '/documents',
    );
  });
});
