// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FileUploader, type UploadFileFn } from '../../src/components/upload/FileUploader';

beforeEach(() => {
  URL.createObjectURL = vi.fn((file: Blob) => `blob:${(file as File).name}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** What the server says when a file is to be deleted, one answer after the other. */
function answers(...given: (Response | Error)[]) {
  const fetch = vi.fn<(address: string, init: RequestInit) => Promise<Response>>(async () => {
    const answer = given.shift();
    if (!answer || answer instanceof Error) throw answer ?? new Error('Nothing was expected.');
    return answer;
  });
  vi.stubGlobal('fetch', fetch);
  return () => fetch.mock.calls.map(([address, { method }]) => `${method} ${address}`);
}
const deleted = () => new Response(null, { status: 204 });

function imageFile(name: string): File {
  return new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], name, { type: 'image/jpeg' });
}

function chooseFiles(files: File[]) {
  const input = screen.getByLabelText(/^Choose (files|a file)$/) as HTMLInputElement;
  fireEvent.change(input, { target: { files } });
  return input;
}

const okUpload: UploadFileFn = async (file, { onProgress }) => {
  onProgress(50);
  onProgress(100);
  return { id: `doc-${file.name}`, name: file.name };
};

describe('FileUploader', () => {
  it('uploads multiple photos with thumbnails, progress and the N of max counter', async () => {
    const onUploaded = vi.fn();
    render(
      <FileUploader
        kind="photo"
        target={{ kind: 'property', id: 'property-1' }}
        max={20}
        uploadFile={okUpload}
        onUploaded={onUploaded}
      />,
    );
    expect(screen.getByText('0 of 20 photos')).toBeTruthy();
    chooseFiles([imageFile('front.jpg'), imageFile('kitchen.jpg')]);
    expect(screen.getByText('2 of 20 photos')).toBeTruthy();
    const images = document.querySelectorAll('img');
    expect(images).toHaveLength(2);
    expect(images[0].getAttribute('src')).toBe('blob:front.jpg');
    await waitFor(() => expect(screen.getAllByText('Uploaded')).toHaveLength(2));
    expect(onUploaded).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('status').textContent).toContain('uploaded');
  });

  it('blocks extra photos before upload and explains the limit', async () => {
    const uploadFile = vi.fn(okUpload);
    render(
      <FileUploader
        kind="photo"
        target={{ kind: 'unit', id: 'unit-1' }}
        max={1}
        uploadFile={uploadFile}
      />,
    );
    chooseFiles([imageFile('a.jpg'), imageFile('b.jpg')]);
    expect(screen.getByText('1 of 1 photos')).toBeTruthy();
    expect(screen.getByRole('alert').textContent).toMatch(/Photo limit reached.*1 of 1/);
    await waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(1));
  });

  it('counts existing photos toward the counter', () => {
    render(
      <FileUploader
        kind="photo"
        target={{ kind: 'property', id: 'property-1' }}
        max={20}
        existingCount={19}
        uploadFile={okUpload}
      />,
    );
    expect(screen.getByText('19 of 20 photos')).toBeTruthy();
    chooseFiles([imageFile('a.jpg'), imageFile('b.jpg')]);
    expect(screen.getByText('20 of 20 photos')).toBeTruthy();
  });

  it('shows inline errors for a disallowed type and an oversize file without uploading them', async () => {
    const uploadFile = vi.fn(okUpload);
    render(
      <FileUploader
        kind="document"
        target={{ kind: 'property', id: 'property-1' }}
        uploadFile={uploadFile}
      />,
    );
    const big = new File(['x'], 'big.pdf', { type: 'application/pdf' });
    Object.defineProperty(big, 'size', { value: 26 * 1024 * 1024 });
    chooseFiles([new File(['hello'], 'notes.txt', { type: 'text/plain' }), big]);
    expect(
      screen.getAllByRole('alert').some((el) => /not allowed/.test(el.textContent ?? '')),
    ).toBe(true);
    expect(screen.getAllByRole('alert').some((el) => /25 MB/.test(el.textContent ?? ''))).toBe(
      true,
    );
    expect(uploadFile).not.toHaveBeenCalled();
    // A document row shows a file-type icon instead of a thumbnail.
    expect(screen.getByText('TXT')).toBeTruthy();
    expect(screen.getByText('PDF')).toBeTruthy();
  });

  it('supports retry after a failed upload and remove', async () => {
    const asked = answers(deleted());
    let attempts = 0;
    const flaky: UploadFileFn = async (file) => {
      attempts += 1;
      if (attempts === 1) throw new Error('Network failed');
      return { id: 'doc-1', name: file.name };
    };
    const user = userEvent.setup();
    render(
      <FileUploader
        kind="photo"
        target={{ kind: 'property', id: 'property-1' }}
        max={10}
        uploadFile={flaky}
      />,
    );
    chooseFiles([imageFile('porch.jpg')]);
    await waitFor(() => expect(screen.getAllByText(/Network failed/).length).toBeGreaterThan(0));
    await user.click(screen.getByRole('button', { name: 'Retry porch.jpg' }));
    await waitFor(() => expect(screen.getByText('Uploaded')).toBeTruthy());
    await user.click(screen.getByRole('button', { name: 'Remove porch.jpg' }));
    await waitFor(() => expect(screen.queryByText('porch.jpg')).toBeNull());
    expect(screen.getByText('0 of 10 photos')).toBeTruthy();
    expect(asked()).toEqual(['DELETE /api/files/doc-1']);
  });

  it('removes a file that never arrived without asking the server', async () => {
    const asked = answers();
    const onRemoved = vi.fn();
    render(
      <FileUploader
        kind="document"
        target={{ kind: 'property', id: 'property-1' }}
        uploadFile={() => Promise.reject(new Error('Network failed'))}
        onRemoved={onRemoved}
      />,
    );
    chooseFiles([imageFile('porch.jpg')]);
    await screen.findByText('Network failed');
    fireEvent.click(screen.getByRole('button', { name: 'Remove porch.jpg' }));
    await waitFor(() => expect(screen.queryByText('porch.jpg')).toBeNull());
    expect(asked()).toEqual([]);
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it('deletes a file that was taken away while it was on its way', async () => {
    const asked = answers(deleted());
    const onUploaded = vi.fn();
    const upload = Promise.withResolvers<{ id: string }>();
    render(
      <FileUploader
        kind="document"
        target={{ kind: 'property', id: 'property-1' }}
        uploadFile={() => upload.promise}
        onUploaded={onUploaded}
      />,
    );
    chooseFiles([imageFile('porch.jpg')]);
    fireEvent.click(await screen.findByRole('button', { name: 'Remove porch.jpg' }));
    await waitFor(() => expect(screen.queryByText('porch.jpg')).toBeNull());
    expect(asked()).toEqual([]);
    upload.resolve({ id: 'doc-1' });
    await waitFor(() => expect(asked()).toEqual(['DELETE /api/files/doc-1']));
    expect(onUploaded).not.toHaveBeenCalled();
    expect(screen.queryByText('porch.jpg')).toBeNull();
  });

  it('leaves what is there to a page that lists the files itself', async () => {
    const onUploaded = vi.fn();
    const uploadFile: UploadFileFn = async (file, context) => {
      if (file.name === 'broken.jpg') throw new Error('Network failed');
      return okUpload(file, context);
    };
    render(
      <FileUploader
        kind="photo"
        target={{ kind: 'property', id: 'property-1' }}
        max={10}
        uploadFile={uploadFile}
        onUploaded={onUploaded}
        listed
      />,
    );
    chooseFiles([imageFile('front.jpg'), imageFile('broken.jpg')]);
    await screen.findByText('Network failed');
    await waitFor(() => expect(screen.queryByText('front.jpg')).toBeNull());
    expect(onUploaded).toHaveBeenCalledExactlyOnceWith(
      { id: 'doc-front.jpg', name: 'front.jpg' },
      expect.objectContaining({ name: 'front.jpg', status: 'done' }),
    );
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:front.jpg');
    // What didn't arrive stays, to be tried again.
    expect(screen.getByRole('button', { name: 'Retry broken.jpg' })).toBeTruthy();
  });

  it('reorders photos and sets a cover photo, client-side', async () => {
    const onOrderChange = vi.fn();
    const onCoverChange = vi.fn();
    const user = userEvent.setup();
    render(
      <FileUploader
        kind="photo"
        target={{ kind: 'property', id: 'property-1' }}
        max={10}
        uploadFile={okUpload}
        onOrderChange={onOrderChange}
        onCoverChange={onCoverChange}
      />,
    );
    chooseFiles([imageFile('first.jpg'), imageFile('second.jpg')]);
    await waitFor(() => expect(screen.getAllByText('Uploaded')).toHaveLength(2));
    await user.click(screen.getByRole('button', { name: 'Move first.jpg later' }));
    const names = [...document.querySelectorAll('li')].map((li) => li.textContent ?? '');
    expect(names[0]).toContain('second.jpg');
    expect(names[1]).toContain('first.jpg');
    expect(onOrderChange).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Set second.jpg as cover' }));
    expect(screen.getAllByText(/Cover/).length).toBeGreaterThan(0);
    expect(onCoverChange).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'second.jpg', isCover: true }),
    );
  });

  it('accepts files dropped onto the drop zone', async () => {
    render(
      <FileUploader
        kind="photo"
        target={{ kind: 'property', id: 'property-1' }}
        max={5}
        uploadFile={okUpload}
      />,
    );
    const zone = screen.getByRole('group', { name: /drop files here/i });
    fireEvent.drop(zone, { dataTransfer: { files: [imageFile('dropped.jpg')] } });
    await waitFor(() => expect(screen.getByText('Uploaded')).toBeTruthy());
    expect(screen.getByText('1 of 5 photos')).toBeTruthy();
  });

  it('shows existing photos counted toward the limit, and takes one away once it is deleted', async () => {
    const asked = answers(
      new Error('No connection'),
      Response.json({ code: 'FORBIDDEN', error: 'This file stays as it is.' }, { status: 403 }),
      new Response(null, { status: 404 }),
    );
    const onRemoved = vi.fn();
    render(
      <FileUploader
        kind="photo"
        target={{ kind: 'unit', id: 'unit-1' }}
        max={10}
        initialFiles={[
          { id: 'p1', name: 'front.jpg', isCover: true },
          { id: 'p2', name: 'rear.jpg' },
        ]}
        stays={({ document }) => document?.id === 'p1'}
        onRemoved={onRemoved}
      />,
    );
    expect(screen.getByText('2 of 10 photos')).toBeTruthy();
    // Nobody asked for their order, or for a cover.
    expect(screen.queryByRole('button', { name: /^(Move|Set) / })).toBeNull();
    expect(screen.queryByLabelText('Remove front.jpg')).toBeNull();
    const remove = () => screen.getByLabelText<HTMLButtonElement>('Remove rear.jpg');
    fireEvent.click(remove());
    expect([remove().textContent, remove().disabled]).toEqual(['Removing…', true]);
    // Why it is still there stands beside it.
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toBe(
        'The file could not be removed. Try again.',
      ),
    );
    fireEvent.click(remove());
    await waitFor(() =>
      expect(screen.queryByRole('alert')?.textContent).toBe('This file stays as it is.'),
    );
    expect(screen.getByText('2 of 10 photos')).toBeTruthy();
    expect(onRemoved).not.toHaveBeenCalled();
    // Somebody else was faster.
    fireEvent.click(remove());
    await waitFor(() => expect(screen.getByText('1 of 10 photos')).toBeTruthy());
    expect(onRemoved).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ document: { id: 'p2', name: 'rear.jpg' } }),
    );
    expect(asked()).toEqual(Array(3).fill('DELETE /api/files/p2'));
  });

  it('keeps the cover first when reordering', () => {
    const onOrderChange = vi.fn();
    render(
      <FileUploader
        kind="photo"
        target={{ kind: 'property', id: 'property-1' }}
        initialFiles={[
          { id: 'p1', name: 'a.jpg', isCover: true },
          { id: 'p2', name: 'b.jpg' },
          { id: 'p3', name: 'c.jpg' },
        ]}
        onOrderChange={onOrderChange}
      />,
    );
    fireEvent.click(screen.getByLabelText('Move c.jpg earlier'));
    const ids = onOrderChange.mock.calls[0][0].map(
      (i: { document: { id: string } }) => i.document.id,
    );
    expect(ids).toEqual(['p1', 'p3', 'p2']);
  });

  it('attaches selected files to a named form field instead of uploading', () => {
    const uploadFile = vi.fn();
    const { container } = render(
      <form>
        <FileUploader kind="photo" formField="photo" multiple={false} uploadFile={uploadFile} />
      </form>,
    );
    chooseFiles([imageFile('one.jpg'), imageFile('two.jpg')]);
    expect(uploadFile).not.toHaveBeenCalled();
    expect(screen.getByText('one.jpg')).toBeTruthy();
    expect(screen.queryByText('two.jpg')).toBeNull();
    expect(container.querySelector('input[name="photo"]')).toBeTruthy();
  });
});
