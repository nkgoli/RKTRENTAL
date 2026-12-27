// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FileUploaderProps } from '@/components/upload';

vi.mock('@/components/upload', () => ({
  FileUploader: ({
    documentKind,
    initialFiles,
    renderItemAction,
    stays,
    onUploaded,
    onRemoved,
  }: FileUploaderProps) => (
    <>
      <ul>
        {initialFiles?.map((file) => {
          const item = { name: file.name, document: file } as never;
          return (
            <li key={file.id}>
              {renderItemAction?.(item)}
              {!stays?.(item) && (
                <button type="button" onClick={() => onRemoved?.(item)}>
                  Remove {file.name}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <button
        type="button"
        onClick={() =>
          onUploaded?.(
            { id: 'new', name: 'Rules.pdf', sizeBytes: 9, kind: documentKind },
            {} as never,
          )
        }
      >
        Upload as {documentKind}
      </button>
    </>
  ),
}));

import { Files, type LeaseFile } from '@/components/lease-editor/Files';

const file = (id: string, kind: LeaseFile['kind'], more: Partial<LeaseFile> = {}): LeaseFile => ({
  id,
  name: `${id}.pdf`,
  sizeBytes: 9,
  kind,
  ...more,
});
function Page({ start }: { start: LeaseFile[] }) {
  const [files, setFiles] = useState(start);
  return (
    <>
      <Files leaseId="lease-1" files={files} onChange={setFiles} />
      <output>
        {files
          .map(({ name, kind, leftOut }) => `${name} ${kind}${leftOut ? ' left out' : ''}`)
          .join(', ')}
      </output>
    </>
  );
}
const choice = (name: string) => screen.getByLabelText(`Use of ${name}`) as HTMLSelectElement;
const shown = (name: string) => choice(name).selectedOptions[0].textContent;
const kept = () => screen.getByRole('status').textContent;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('files added to a lease', () => {
  it('signs a new file with the lease', async () => {
    render(<Page start={[]} />);
    await userEvent.click(screen.getByRole('button', { name: 'Upload as ADDENDUM' }));
    expect(screen.getByRole('status').textContent).toBe('Rules.pdf ADDENDUM');
    expect(shown('Rules.pdf')).toBe('Signed with the lease');
  });

  it('opens a file in a tab of its own', () => {
    render(<Page start={[file('pets', 'ADDENDUM')]} />);
    const link = screen.getByRole('link', { name: 'Open pets.pdf (opens in a new tab)' });
    expect(link.getAttribute('href')).toBe('/api/files/pets/preview');
    expect(link.getAttribute('target')).toBe('_blank');
  });

  it('only calls a file signed when it really is part of what goes out', () => {
    render(
      <Page
        start={[file('pets', 'ADDENDUM'), file('scan', 'LEASE'), file('lead', 'DISCLOSURE')]}
      />,
    );
    expect(shown('pets.pdf')).toBe('Signed with the lease');
    expect(shown('scan.pdf')).toBe('Shared, not signed');
    expect(shown('lead.pdf')).toBe('Shared, not signed');
  });

  it('changes a file’s use once the server has', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 500 }))
      .mockResolvedValueOnce(Response.json({}));
    vi.stubGlobal('fetch', fetch);
    render(<Page start={[file('lead', 'DISCLOSURE')]} />);
    await userEvent.selectOptions(choice('lead.pdf'), 'Signed with the lease');
    expect((await screen.findByRole('alert')).textContent).toContain('lead.pdf');
    expect(shown('lead.pdf')).toBe('Shared, not signed');
    await userEvent.selectOptions(choice('lead.pdf'), 'Signed with the lease');
    await waitFor(() => expect(shown('lead.pdf')).toBe('Signed with the lease'));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/files/lead',
      expect.objectContaining({ method: 'PATCH', body: '{"kind":"ADDENDUM"}' }),
    );
  });

  it('forgets a file that was removed', async () => {
    render(<Page start={[file('pets', 'ADDENDUM'), file('scan', 'LEASE')]} />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove pets.pdf' }));
    expect(kept()).toBe('scan.pdf LEASE');
  });

  it('keeps what was sent before, and leaves it out of the next version', async () => {
    const refusal = 'This file was signed with the lease.';
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ code: 'FORBIDDEN', error: refusal }, { status: 403 }))
      .mockImplementation(async () => Response.json({ file: {} }));
    vi.stubGlobal('fetch', fetch);
    render(
      <Page
        start={[
          file('pets', 'ADDENDUM', { sent: true }),
          file('signed', 'LEASE', { sent: true }),
          file('lead', 'ADDENDUM'),
        ]}
      />,
    );
    const uses = (name: string) => [...choice(name).options].map(({ text }) => text);
    expect(uses('pets.pdf')).toEqual(['Signed with the lease', 'Left out']);
    expect(uses('lead.pdf')).toEqual(['Signed with the lease', 'Shared, not signed']);
    // The signed copy itself has nothing to decide, and neither can be removed.
    expect(screen.queryByLabelText('Use of signed.pdf')).toBeNull();
    expect(
      screen.getAllByRole('button', { name: /^Remove/ }).map(({ textContent }) => textContent),
    ).toEqual(['Remove lead.pdf']);

    await userEvent.selectOptions(choice('pets.pdf'), 'Left out');
    expect((await screen.findByRole('alert')).textContent).toBe(refusal);
    expect(shown('pets.pdf')).toBe('Signed with the lease');
    await userEvent.selectOptions(choice('pets.pdf'), 'Left out');
    await waitFor(() => expect(shown('pets.pdf')).toBe('Left out'));
    expect(kept()).toBe('pets.pdf ADDENDUM left out, signed.pdf LEASE, lead.pdf ADDENDUM');
    await userEvent.selectOptions(choice('pets.pdf'), 'Signed with the lease');
    await waitFor(() => expect(shown('pets.pdf')).toBe('Signed with the lease'));
    expect(kept()).toBe('pets.pdf ADDENDUM, signed.pdf LEASE, lead.pdf ADDENDUM');
    expect(fetch.mock.calls.map(([address, { body }]) => [address, body])).toEqual([
      ['/api/files/pets', '{"leftOut":true}'],
      ['/api/files/pets', '{"leftOut":true}'],
      ['/api/files/pets', '{"leftOut":false}'],
    ]);
  });
});
