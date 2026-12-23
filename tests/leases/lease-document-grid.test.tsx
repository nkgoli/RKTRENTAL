// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  LeaseDocumentGrid,
  type LeaseDocumentItem,
} from '@/app/(manager)/leases/[id]/LeaseDocumentGrid';
import { ToastProvider } from '@/components/ui/Toast';

const file = (patch: Partial<LeaseDocumentItem> = {}): LeaseDocumentItem => ({
  id: 'file-1',
  name: 'Original.pdf',
  kind: 'lease',
  uploaded: 'Oct 19, 2026',
  mimeType: 'application/pdf',
  ...patch,
});
const show = (...documents: LeaseDocumentItem[]) =>
  render(
    <ToastProvider>
      <LeaseDocumentGrid leaseId="lease-1" documents={documents} />
    </ToastProvider>,
  );
/** Opens a file's menu and picks one of its actions. */
async function pick(user: ReturnType<typeof userEvent.setup>, name: string, action: string) {
  await user.click(screen.getByRole('button', { name: `More for ${name}` }));
  await user.click(screen.getByRole('button', { name: action }));
}
const toast = () => document.querySelector('.toast')?.textContent;

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close() {
    this.open = false;
    // Browsers say so a moment later, once the focus is back where it was.
    setTimeout(() => this.dispatchEvent(new Event('close')));
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('lease documents', () => {
  it('groups the files and opens or downloads each one', () => {
    show(
      file({ id: 'doc-1', name: 'Signed lease.pdf', signed: true, kept: true }),
      file({ id: 'doc-2', name: 'Move-in.jpg', kind: 'inspection', mimeType: 'image/jpeg' }),
      file({ id: 'doc-3', name: 'Notes.docx', mimeType: 'application/msword' }),
    );
    const signed = within(screen.getByRole('region', { name: 'Signed agreement' }));
    expect(signed.getByRole('article').textContent).toContain('Signed lease.pdf');
    expect(signed.getByRole('link', { name: 'Download Signed lease.pdf' })).toHaveProperty(
      'href',
      expect.stringContaining('/api/files/doc-1/download'),
    );
    expect(screen.getByRole('link', { name: /^Preview Move-in\.jpg/ })).toHaveProperty(
      'href',
      expect.stringContaining('/api/files/doc-2/preview'),
    );
    // A browser cannot show this one, so it is only downloaded.
    expect(screen.queryByRole('link', { name: /^Preview Notes\.docx/ })).toBeNull();
  });

  it('says who will see a file before it is added', () => {
    render(
      <ToastProvider>
        <LeaseDocumentGrid leaseId="lease-1" documents={[]} withUploader />
      </ToastProvider>,
    );
    expect(screen.getByText(/up to 25 MB each · visible to your tenant$/)).toBeTruthy();
  });

  it('keeps a file that is part of a lease sent for signature', async () => {
    const user = userEvent.setup();
    show(file({ kept: true }));
    await user.click(screen.getByRole('button', { name: 'More for Original.pdf' }));
    expect(screen.getByRole('button', { name: 'Delete Part of the lease' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keeps the new name in the dialog until the server has it', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json({ message: 'Enter a document name.' }))
      .mockResolvedValueOnce(Response.json({ ok: true, name: 'Confirmed.pdf' }));
    vi.stubGlobal('fetch', fetch);
    const user = userEvent.setup();
    show(file());
    await pick(user, 'Original.pdf', 'Rename');
    const dialog = within(screen.getByRole('dialog', { name: 'Rename file' }));
    const name = dialog.getByRole('textbox', { name: 'Name' }) as HTMLInputElement;
    await user.clear(name);
    await user.type(name, 'Proposed.pdf');
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    expect((await dialog.findByRole('alert')).textContent).toContain('Please try again.');
    expect(name.value).toBe('Proposed.pdf');
    expect(screen.getByText('Original.pdf', { selector: 'strong' })).toBeTruthy();
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    expect((await dialog.findByText('Enter a document name.')).id).toBe(
      name.getAttribute('aria-describedby'),
    );
    await user.click(dialog.getByRole('button', { name: 'Save' }));
    await screen.findByText('Confirmed.pdf', { selector: 'strong' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(toast()).toContain('File renamed');
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'More for Confirmed.pdf' }),
      ),
    );
    expect(fetch.mock.calls[0][0]).toBe('/leases/lease-1/documents/rename');
    expect(Object.fromEntries(fetch.mock.calls[0][1].body)).toEqual({
      id: 'file-1',
      leaseId: 'lease-1',
      name: 'Proposed.pdf',
    });
  });

  it('asks before deleting and drops the row only once the server has', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetch);
    const user = userEvent.setup();
    show(file());
    await pick(user, 'Original.pdf', 'Delete');
    const dialog = within(screen.getByRole('dialog', { name: 'Delete Original.pdf?' }));
    expect(document.activeElement).toBe(dialog.getByRole('button', { name: 'Cancel' }));
    expect(fetch).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Delete' }));
    expect((await dialog.findByRole('alert')).textContent).toContain('Please try again.');
    expect(screen.getByRole('article')).toBeTruthy();
    expect(toast()).toBeUndefined();
    await user.click(dialog.getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(screen.queryByRole('article')).toBeNull());
    expect(fetch).toHaveBeenLastCalledWith('/api/files/file-1', { method: 'DELETE' });
    expect(toast()).toContain('Original.pdf deleted');
    expect(screen.getByText('No lease documents yet.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).not.toBe(document.body));
  });
});
