// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  signed: vi.fn<(leaseId: string, form: FormData) => Promise<unknown>>(),
  unsigned: vi.fn<(leaseId: string) => Promise<unknown>>(),
  back: vi.fn<(leaseId: string) => Promise<unknown>>(),
  refresh: vi.fn(),
  send: vi.fn<(url: string, init: { body: FormData }) => Promise<unknown>>(),
}));
vi.mock('@/app/(manager)/leases/paper-actions', () => ({
  signedOnPaperAction: mocks.signed,
  notSignedAction: mocks.unsigned,
  takeBackAction: mocks.back,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import { SignaturesMenu, SignedOnPaper, UploadCopy } from '@/components/lease-signing/OnPaper';
import { ToastProvider } from '@/components/ui';
import { browserParts } from '../lease-editor/fixture';

const saved = { saved: true };
const scan = (name: string) => new File(['%PDF-1.4'], name, { type: 'application/pdf' });
const answer = (ok: boolean, error?: string) => ({ ok, json: async () => ({ error }) });
const show = (part: React.ReactNode) => render(<ToastProvider>{part}</ToastProvider>);
const button = (name: string) => screen.getByRole('button', { name });
const press = (name: string) => fireEvent.click(button(name));
/** Whatever was saved before is done. */
const ready = () => waitFor(() => expect(button('Save')).toHaveProperty('disabled', false));
const dialog = (name: string) => within(screen.getByRole('dialog', { name }));
const add = (...files: File[]) =>
  fireEvent.change(screen.getByLabelText(/^(Upload lease|Add a file)$/), { target: { files } });
/** The files that went to the server, and where they belong. */
const sent = () =>
  mocks.send.mock.calls.map(([url, { body }]) => [
    url,
    body.get('targetType'),
    body.get('targetId'),
    body.get('kind'),
    (body.get('file') as File).name,
  ]);
const row = (name: string) => ['/api/files', 'lease', 'lease-1', 'LEASE', name];

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  vi.stubGlobal('fetch', mocks.send);
  for (const action of [mocks.signed, mocks.unsigned, mocks.back]) action.mockResolvedValue(saved);
  mocks.send.mockResolvedValue(answer(true));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('a lease that was signed by hand', () => {
  it('is marked with the day and gets its pages', async () => {
    show(<SignedOnPaper leaseId="lease-1" />);
    press('Signed on paper');
    add(scan('Page 1.pdf'), scan('Page 2.pdf'));
    fireEvent.change(dialog('Signed on paper').getByLabelText(/^Signed on/), {
      target: { value: '2026-01-03' },
    });
    press('Save');
    expect(await screen.findByText('Lease saved')).toBeTruthy();
    const [leaseId, form] = mocks.signed.mock.calls[0];
    expect([leaseId, form.get('signedOn')]).toEqual(['lease-1', '2026-01-03']);
    expect(sent()).toEqual([row('Page 1.pdf'), row('Page 2.pdf')]);
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog', { name: 'Signed on paper' })).toBeNull();
  });

  it('needs neither the day nor a file', async () => {
    const onSaved = vi.fn();
    show(<SignedOnPaper leaseId="lease-1" onSaved={onSaved} />);
    press('Signed on paper');
    press('Save');
    await waitFor(() => expect(onSaved).toHaveBeenCalledOnce());
    expect(mocks.signed.mock.calls[0][1].get('signedOn')).toBe('');
    expect(mocks.send).not.toHaveBeenCalled();
    // Whoever asked shows what became of it.
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('says what is wrong and saves nothing then', async () => {
    mocks.signed.mockResolvedValueOnce({ problems: { signedOn: 'This date is in the future.' } });
    show(<SignedOnPaper leaseId="lease-1" />);
    press('Signed on paper');
    add(scan('Lease.pdf'));
    press('Save');
    expect(await screen.findByText('This date is in the future.')).toBeTruthy();
    expect(mocks.send).not.toHaveBeenCalled();
    mocks.signed.mockResolvedValueOnce({
      problems: {},
      message: 'Finish this lease first. Enter a monthly rent greater than zero.',
    });
    await ready();
    press('Save');
    expect(
      (await dialog('Signed on paper').findByText(/^Finish this lease first\./)).closest(
        '[role="alert"]',
      ),
    ).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('is marked once, however often a file is tried again', async () => {
    mocks.send
      .mockResolvedValueOnce(answer(true))
      .mockResolvedValueOnce(answer(false, 'This file is empty.'));
    show(<SignedOnPaper leaseId="lease-1" />);
    press('Signed on paper');
    add(scan('Page 1.pdf'), scan('Page 2.pdf'));
    press('Save');
    expect(await screen.findByText('This file is empty.')).toBeTruthy();
    // The lease is signed by now. Only the file is missing.
    const box = dialog('Signed on paper');
    expect(box.getByRole('img', { name: 'Uploaded' })).toBeTruthy();
    expect(box.queryByLabelText(/^Signed on/)).toBeNull();
    await ready();
    press('Save');
    expect(await screen.findByText('Lease saved')).toBeTruthy();
    expect(mocks.signed).toHaveBeenCalledOnce();
    expect(sent()).toEqual([row('Page 1.pdf'), row('Page 2.pdf'), row('Page 2.pdf')]);
  });

  it('shows the page again when it is closed without the file that failed', async () => {
    mocks.send.mockRejectedValueOnce(new Error('offline'));
    show(<SignedOnPaper leaseId="lease-1" />);
    press('Signed on paper');
    add(scan('Lease.pdf'));
    press('Save');
    expect(await screen.findByText('This file could not be uploaded.')).toBeTruthy();
    await ready();
    fireEvent.click(dialog('Signed on paper').getAllByRole('button', { name: 'Close' }).at(-1)!);
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('gets a copy later', async () => {
    show(<UploadCopy leaseId="lease-1" />);
    press('Upload a copy');
    press('Save');
    expect(await screen.findByText('Choose a file.')).toBeTruthy();
    await ready();
    add(scan('Lease.pdf'));
    press('Save');
    expect(await screen.findByText('Lease saved')).toBeTruthy();
    expect(sent()).toEqual([row('Lease.pdf')]);
    expect(mocks.signed).not.toHaveBeenCalled();
  });
});

describe('the menu beside the signatures', () => {
  const menu = (props: Partial<Parameters<typeof SignaturesMenu>[0]> = {}) => {
    const { container } = show(
      <SignaturesMenu
        leaseId="lease-1"
        state="sent"
        signedOn={null}
        signed={[]}
        written
        printable
        {...props}
      />,
    );
    container.querySelector('details')!.open = true;
    return within(container)
      .getAllByRole('listitem')
      .map((entry) => entry.textContent);
  };

  it('takes a lease back that is out for signature', async () => {
    expect(menu({ signed: ['Alex Rivera', 'Sam Lee'] })).toEqual([
      'Signed on paper',
      'Take back',
      'Print',
    ]);
    expect(
      screen.getByRole('link', { name: 'Print lease (opens in a new tab)' }).getAttribute('href'),
    ).toBe('/leases/lease-1/print');
    press('Take back');
    const box = dialog('Take this lease back?');
    expect(
      box.getByText(
        'Nobody can sign it until you send it again. Alex Rivera and Sam Lee will have to sign again.',
      ),
    ).toBeTruthy();
    mocks.back.mockResolvedValueOnce({
      problems: {},
      message: 'Everyone has signed this lease.',
    });
    fireEvent.click(box.getByRole('button', { name: 'Take back' }));
    expect(await box.findByText('Everyone has signed this lease.')).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(box.getByRole('button', { name: 'Take back' })).toHaveProperty('disabled', false),
    );
    fireEvent.click(box.getByRole('button', { name: 'Take back' }));
    expect(await screen.findByText('Lease taken back')).toBeTruthy();
    expect(mocks.back).toHaveBeenLastCalledWith('lease-1');
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('says that the link stops when it was signed on paper instead', () => {
    menu();
    press('Signed on paper');
    expect(dialog('Signed on paper').getByText('The signing link stops working.')).toBeTruthy();
  });

  it('puts the day right, or says that it was not signed after all', async () => {
    expect(menu({ state: 'paper', signedOn: '2026-01-03' })).toEqual([
      'Add a file',
      'Signing date',
      'Not signed',
      'Print',
    ]);
    press('Signing date');
    const day = dialog('Signing date').getByLabelText(/^Signed on/);
    expect(day).toHaveProperty('value', '2026-01-03');
    expect(screen.queryByLabelText('Upload lease')).toBeNull();
    fireEvent.change(day, { target: { value: '2026-01-04' } });
    press('Save');
    expect(await screen.findByText('Lease saved')).toBeTruthy();
    expect(mocks.signed.mock.calls[0][1].get('signedOn')).toBe('2026-01-04');

    press('Not signed');
    fireEvent.click(dialog('Mark as not signed?').getByRole('button', { name: 'Not signed' }));
    await waitFor(() => expect(mocks.unsigned).toHaveBeenCalledWith('lease-1'));
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalledTimes(2));
  });

  it('has no way to send what was not written here, and none to print it', () => {
    expect(menu({ state: 'paper', written: false, printable: false })).toEqual([
      'Add a file',
      'Signing date',
    ]);
  });
});
