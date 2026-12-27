// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileUploaderProps } from '@/components/upload';

const refresh = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
vi.mock('@/components/upload', () => ({
  FileUploader: ({ documentKind, target, note, listed, onUploaded }: FileUploaderProps) => (
    <button
      type="button"
      onClick={() => onUploaded?.({ id: 'new', name: 'Scan.pdf' }, {} as never)}
    >
      {JSON.stringify({ documentKind, target, note, listed })}
    </button>
  ),
}));

import {
  LeaseDocumentGrid,
  type LeaseDocumentItem,
} from '@/app/(manager)/leases/[id]/LeaseDocumentGrid';
import { ToastProvider } from '@/components/ui/Toast';
import { FREE } from '@/lib/storage/acts';

const file = (patch: Partial<LeaseDocumentItem> = {}): LeaseDocumentItem => ({
  id: 'file-1',
  name: 'Original.pdf',
  kind: 'LEASE',
  uploaded: 'Oct 19, 2026',
  mimeType: 'application/pdf',
  caption: null,
  place: 'lease:lease-1',
  acts: FREE,
  ...patch,
});
const show = (...documents: LeaseDocumentItem[]) =>
  render(
    <ToastProvider>
      <LeaseDocumentGrid leaseId="lease-1" documents={documents} />
    </ToastProvider>,
  );
/** Each group with its files. */
const groups = () =>
  screen.queryAllByRole('region').map((group) => [
    group.getAttribute('aria-label'),
    ...within(group)
      .getAllByRole('article')
      .map((row) => row.querySelector('strong')?.textContent),
  ]);
const row = (name: string) =>
  screen.getAllByRole('article').find((one) => one.textContent?.includes(name))!;
const box = () => JSON.parse(screen.getByRole('button', { name: /documentKind/ }).textContent!);

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('lease documents', () => {
  it('stand in groups, each one to open, to download and to change', () => {
    show(
      file({ id: 'doc-1', name: 'Signed lease.pdf', signed: true, size: '24 KB' }),
      file({ id: 'doc-2', name: 'Move-in.jpg', kind: 'INSPECTION', mimeType: 'image/jpeg' }),
      file({ id: 'doc-3', name: 'Notes.docx', mimeType: 'application/msword' }),
      file({ id: 'doc-4', name: 'License.pdf', kind: 'ID' }),
    );
    expect(groups()).toEqual([
      ['Signed agreement', 'Signed lease.pdf'],
      ['Inspections & IDs', 'Move-in.jpg', 'License.pdf'],
      ['Other files', 'Notes.docx'],
    ]);
    const signed = row('Signed lease.pdf');
    expect(signed.querySelector('small')?.textContent).toBe('Lease · Oct 19, 2026 · 24 KB');
    expect(signed.textContent).toContain('Signed');
    expect(
      within(signed).getByRole('link', { name: 'Download Signed lease.pdf' }).getAttribute('href'),
    ).toBe('/api/files/doc-1/download');
    expect(screen.getByRole('link', { name: /^Preview Move-in\.jpg/ }).getAttribute('href')).toBe(
      '/api/files/doc-2/preview',
    );
    // A browser cannot show this one, so it is only downloaded.
    expect(screen.queryByRole('link', { name: /^Preview Notes\.docx/ })).toBeNull();
    expect(row('License.pdf').textContent).toContain('Restricted');
    expect(screen.getAllByRole('button', { name: /^More for / })).toHaveLength(4);
  });

  it('are no addendum any more once one was left out', () => {
    const sent = { ...FREE, sentWith: 'lease' as const };
    show(
      file({ id: 'pets', name: 'Pets.pdf', kind: 'ADDENDUM', acts: { ...sent, leave: 'out' } }),
      file({ id: 'pool', name: 'Pool.pdf', kind: 'ADDENDUM', acts: { ...sent, leave: 'back' } }),
    );
    expect(groups()).toEqual([
      ['Addendums', 'Pets.pdf'],
      ['Other files', 'Pool.pdf'],
    ]);
    expect(row('Pool.pdf').textContent).toContain('Left out');
    expect(row('Pets.pdf').textContent).not.toContain('Left out');
  });

  it('are added as what they are, and say who will see them', async () => {
    show();
    expect(screen.getByText('No lease documents yet.')).toBeTruthy();
    const type = screen.getByRole<HTMLSelectElement>('combobox', { name: 'Type' });
    // Photos show a home, and stand with it.
    expect([...type.options].map(({ text }) => text)).toEqual([
      ...['Lease', 'Addendum', 'Disclosure', 'Notice', 'Inspection', 'ID', 'Other'],
    ]);
    expect(box()).toEqual({
      documentKind: 'LEASE',
      target: { kind: 'lease', id: 'lease-1' },
      note: 'visible to your tenant',
      listed: true,
    });
    await userEvent.selectOptions(type, 'ID');
    expect(box()).toMatchObject({ documentKind: 'ID', note: 'not visible to your tenant' });
    await userEvent.click(screen.getByRole('button', { name: /documentKind/ }));
    expect(document.querySelector('.toast')?.textContent).toContain('Scan.pdf uploaded');
    expect(refresh).toHaveBeenCalledOnce();
  });
});
