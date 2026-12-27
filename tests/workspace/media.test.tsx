// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PropertyDetail } from '@/lib/properties/data';
import { ToastProvider } from '@/components/ui';
import { WorkspaceMedia } from '@/components/workspace/WorkspaceMedia';
import { browserParts } from '../lease-editor/fixture';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

const photos = [{
  id: 'exterior', name: 'exterior.png', kind: 'PHOTO', mimeType: 'image/png',
  sizeBytes: 20, createdAt: new Date(), isCover: true, caption: 'Exterior',
}, {
  id: 'missing', name: 'missing.png', kind: 'PHOTO', mimeType: 'image/png',
  sizeBytes: 20, createdAt: new Date(), isCover: false, caption: null,
}] as PropertyDetail['photos'];

const files = [{
  id: 'roof', name: 'Roof warranty.pdf', kind: 'OTHER', mimeType: 'application/pdf',
  sizeBytes: 2048, createdAt: new Date('2026-12-01T00:00:00Z'), isCover: false, caption: null,
}, {
  id: 'lead', name: 'Lead paint.pdf', kind: 'DISCLOSURE', mimeType: 'application/pdf',
  sizeBytes: 2048, createdAt: new Date('2026-12-01T00:00:00Z'), isCover: false, caption: null,
}] as PropertyDetail['files'];

describe('Overview media card', () => {
  it('shows a compact photo grid, cover badge, document heading and one photo counter', () => {
    render(<WorkspaceMedia target={{ kind: 'property', id: 'elm' }} photos={photos} files={[]} />);
    expect(screen.getByLabelText('Property photos')).toBeTruthy();
    expect(screen.getByText('Cover')).toBeTruthy();
    expect(screen.getByText('Property documents')).toBeTruthy();
    expect(screen.getAllByText('2 of 20 photos')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Set cover · missing.png' })).toBeTruthy();
    // A photo goes by what it shows.
    expect(screen.getByText('Exterior')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'More for Exterior' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'More for missing.png' })).toBeTruthy();
    expect(screen.queryByText('Move down')).toBeNull();
  });

  it('replaces a broken thumbnail with a labeled placeholder', () => {
    render(<WorkspaceMedia target={{ kind: 'unit', id: '4b' }} photos={photos} files={[]} />);
    expect(screen.getByText('Unit documents')).toBeTruthy();
    fireEvent.error(screen.getByAltText('missing.png'));
    expect(screen.getByRole('img', { name: 'Preview unavailable for missing.png' })).toBeTruthy();
  });
  it('does not delete a photo until its named confirmation is accepted', async () => {
    browserParts();
    const request = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', request);
    render(<ToastProvider><WorkspaceMedia target={{ kind: 'property', id: 'elm' }} photos={photos} files={[]} /></ToastProvider>);
    fireEvent.click(screen.getByRole('button', { name: 'More for missing.png' }));
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete missing.png?' });
    expect(request).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(request).toHaveBeenCalledExactlyOnceWith('/api/files/missing', { method: 'DELETE' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(refresh).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(screen.getByLabelText('Property photos'));
  });
  it('lists the papers with what they are, each with its own menu', async () => {
    browserParts();
    const request = vi.fn(async () => Response.json({ groups: [
      { label: 'Homes', places: [{ value: 'unit:4b', label: 'Maple Court · Unit 4B' }] },
      { label: 'Properties', places: [{ value: 'property:elm', label: '18 Elm Street' }] },
    ] }));
    vi.stubGlobal('fetch', request);
    render(<WorkspaceMedia target={{ kind: 'property', id: 'elm' }} photos={[]} files={files} />);
    expect([...document.querySelectorAll('.file small')].map(({ textContent }) => textContent)).toEqual([
      'Other · Dec 1, 2026 · 2 KB',
      'Disclosure · Dec 1, 2026 · 2 KB',
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'More for Lead paint.pdf' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' }).at(-1)!);
    const dialog = within(screen.getByRole('dialog', { name: 'Edit file' }));
    const place = dialog.getByLabelText<HTMLSelectElement>('Belongs to');
    await waitFor(() => expect(place.value).toBe('property:elm'));
    expect(request).toHaveBeenCalledExactlyOnceWith('/api/files/lead/places');
  });
});
