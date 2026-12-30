// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({ save: vi.fn(), start: vi.fn(), remove: vi.fn() }));
vi.mock('@/app/(manager)/leases/new/actions', () => ({
  saveLeaseDraftAction: mocks.save,
  startLeaseAction: mocks.start,
}));
vi.mock('@/app/(manager)/leases/actions', () => ({ deleteDraftLeaseAction: mocks.remove }));
vi.mock('@/app/(manager)/owners/actions', () => ({ chooseOwnerAction: vi.fn() }));
vi.mock('@/components/upload', () => ({ FileUploader: () => <div>Upload files</div> }));

import { LeaseEditor, type LeaseEditorProps } from '@/components/lease-editor/LeaseEditor';
import { ToastProvider } from '@/components/ui';
import {
  browserParts,
  editorProps,
  leaseDraft,
  pageButton,
  savedAgain,
  tenant,
  withTenant,
} from './fixture';

const show = (overrides: Partial<LeaseEditorProps> = {}) =>
  render(
    <ToastProvider>
      <LeaseEditor {...editorProps(overrides)} />
    </ToastProvider>,
  );
const status = () => screen.getAllByRole('status')[0].textContent;
const becomes = (text: string) => waitFor(() => expect(status()).toBe(text), { timeout: 3000 });
const startDate = () => screen.getByLabelText<HTMLInputElement>('Starts');
const setStart = (value: string) => fireEvent.change(startDate(), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const close = (init = {}) => fireEvent.click(screen.getByRole('link', { name: 'Close' }), init);
const exitHref = '/leasing?home=unit-synthetic';
let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  mocks.save.mockResolvedValue(savedAgain);
  assign = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, assign },
  });
  vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
});
afterEach(cleanup);

describe('saving a lease', () => {
  it('saves by itself, each time on top of the last one', async () => {
    show();
    expect(status()).toBe('Saved');
    setStart('2035-02-01');
    expect(status()).toBe('Saving…');
    await becomes('Saved');
    expect(mocks.save.mock.calls[0][0]).toMatchObject({
      leaseId: 'draft-synthetic',
      basedOn: '2034-12-01T00:00:00.000Z',
      draft: { startDate: '2035-02-01', endDate: '2036-01-31' },
    });
    fireEvent.change(screen.getByLabelText('Deposit'), { target: { value: '1500' } });
    await becomes('Saved');
    expect(mocks.save.mock.calls[1][0]).toMatchObject({
      basedOn: savedAgain.savedAt,
      draft: { startDate: '2035-02-01', deposit: '1500' },
    });
  });

  it('stores a new lease once it has dates and gives the page its address', async () => {
    show({ leaseId: null, savedAt: null });
    expect(status()).toBe('');
    expect(screen.queryByRole('button', { name: 'Delete draft' })).toBeNull();
    // Files belong to a lease that is stored.
    expect(screen.queryByText('Upload files')).toBeNull();
    setStart('');
    expect(status()).toBe('');
    setStart('2035-03-01');
    await becomes('Saved');
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.save.mock.calls[0][0].leaseId).toBeNull();
    expect(window.history.replaceState).toHaveBeenCalledWith(
      null,
      '',
      '/leases/new?draft=draft-synthetic',
    );
    expect(screen.getByRole('button', { name: 'Delete draft' })).toBeTruthy();
    expect(screen.getByText('Upload files')).toBeTruthy();
  });

  it('leaves nothing behind when a new lease was only looked at', async () => {
    show({ leaseId: null, savedAt: null });
    close();
    await waitFor(() => expect(assign).toHaveBeenCalledWith(exitHref));
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('keeps what was typed when a save fails and tries again', async () => {
    mocks.save.mockRejectedValueOnce(new Error('connection lost'));
    show();
    setStart('2035-03-01');
    await becomes('Not saved');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Your changes could not be saved.');
    expect(startDate().value).toBe('2035-03-01');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await becomes('Saved');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mocks.save.mock.calls[1][0].draft.startDate).toBe('2035-03-01');
  });

  it('saves before closing leaves the page, and leaves a new tab to the browser', async () => {
    show();
    setStart('2035-04-01');
    close({ ctrlKey: true });
    expect(mocks.save).not.toHaveBeenCalled();
    close();
    await waitFor(() => expect(assign).toHaveBeenCalledWith(exitHref));
    expect(mocks.save.mock.calls[0][0].draft.startDate).toBe('2035-04-01');
  });

  it('asks before closing loses something', async () => {
    mocks.save.mockResolvedValue({ error: 'Could not save.' });
    show();
    setStart('2035-04-01');
    close();
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    expect(assign).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave' }));
    expect(assign).toHaveBeenCalledWith(exitHref);
  });
});

describe('two people in one lease', () => {
  const theirs = {
    leaseId: 'draft-synthetic',
    unitId: 'unit-synthetic',
    renewId: null,
    step: 0,
    furthestStep: 0,
    savedAt: '2034-12-01T09:00:00.000Z',
    draft: leaseDraft({ startDate: '2035-06-01' }),
  };
  const collide = async () => {
    mocks.save.mockResolvedValueOnce({ conflict: theirs });
    show();
    setStart('2035-05-01');
    const alert = await screen.findByRole('alert', {}, { timeout: 3000 });
    expect(alert.textContent).toContain('Someone else also changed this lease');
    // Nothing is overwritten until someone chooses.
    setStart('2035-05-02');
    expect(mocks.save).toHaveBeenCalledTimes(1);
  };

  it('keeps mine', async () => {
    await collide();
    press('Keep mine');
    await becomes('Saved');
    expect(mocks.save.mock.calls[1][0]).toMatchObject({
      basedOn: theirs.savedAt,
      draft: { startDate: '2035-05-02' },
    });
  });

  it('loads theirs', async () => {
    await collide();
    press('Load theirs');
    expect(startDate().value).toBe('2035-06-01');
    await becomes('Saved');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('what cannot be right', () => {
  it('names a missing rent only once somebody tries to send the lease', () => {
    show({ draft: leaseDraft({ ...withTenant, monthlyRent: '' }) });
    const rent = screen.getByLabelText('Each month');
    expect(rent.getAttribute('aria-invalid')).toBeNull();
    press('Send to sign');
    expect(rent.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(rent);
    expect(document.getElementById(rent.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Enter a monthly rent greater than zero.',
    );
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('refuses dates that overlap another lease of the home at once', () => {
    const taken = [{ startDate: '2034-06-01', endDate: '2035-05-31' }];
    show({ draft: leaseDraft(withTenant), taken });
    const message = 'Already leased June 1, 2034 to May 31, 2035.';
    expect(screen.getByText(message)).toBeTruthy();
    press('Send to sign');
    expect(document.activeElement).toBe(startDate());
    setStart('2035-06-01');
    expect(screen.queryByText(message)).toBeNull();
    press('Send to sign');
    expect(screen.getByRole('dialog', { name: 'Send to sign' })).toBeTruthy();
  });
});

describe('deleting the draft', () => {
  const ask = () => press('Delete draft');
  const dialog = () =>
    screen.getByRole('dialog', { name: 'Delete draft lease for Synthetic Court · Unit 2?' });
  const confirm = () =>
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Delete draft' }));
  const files = [{ id: 'file', name: 'Addendum.pdf', sizeBytes: 1000, kind: 'ADDENDUM' as const }];

  it('names the tenant, the files and the lease that stays, and Cancel changes nothing', async () => {
    const user = userEvent.setup();
    show({ draft: leaseDraft(withTenant), files, renewId: 'lease-source' });
    ask();
    const box = dialog();
    expect(box.textContent).toContain(
      `Deletes the draft for ${tenant.name} and its uploaded file. The current lease stays active.`,
    );
    const cancel = within(box).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    await user.keyboard('{Enter}');
    expect(box.hasAttribute('open')).toBe(false);
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('names what was written down about it', () => {
    show({ draft: leaseDraft(withTenant), files, noteCount: 2 });
    ask();
    expect(dialog().textContent).toContain(
      `Deletes the draft for ${tenant.name}, its uploaded file, and its 2 notes. `,
    );
  });

  it('is not offered once the lease was sent before', () => {
    show({ sent: true });
    expect(screen.queryByRole('button', { name: 'Delete draft', hidden: true })).toBeNull();
  });

  it('holds every write while a confirmed delete is under way', async () => {
    // Success redirects on the server, so the action does not settle while the page is up. It is
    // settled at the end only because React entangles pending actions across later tests.
    let settle: (value: unknown) => void = () => {};
    mocks.remove.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    show({ draft: leaseDraft(withTenant) });
    // Typed a moment before, so its save would have come after the delete.
    setStart('2035-07-01');
    ask();
    confirm();
    await waitFor(() => expect(mocks.remove).toHaveBeenCalled());
    expect(Object.fromEntries(mocks.remove.mock.calls[0][1] as FormData)).toEqual({
      leaseId: 'draft-synthetic',
      returnTo: 'leasing',
    });
    await becomes('Deleting…');
    for (const name of ['Undo', 'Redo', 'Send to sign'])
      expect(pageButton(name)).toHaveProperty('disabled', true);
    expect(screen.getByRole('complementary').closest('[inert]')).toBeTruthy();
    close();
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(mocks.save).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
    settle({ message: 'This draft is no longer open.' });
    // It was not deleted after all, so nothing typed is lost.
    await becomes('Saved');
    expect(mocks.save.mock.calls[0][0].draft.startDate).toBe('2035-07-01');
  });

  it('keeps a refusal in the dialog and leaves the lease usable', async () => {
    mocks.remove.mockResolvedValue({
      message: 'This draft has been sent for signature, so its agreement history is kept.',
    });
    show();
    ask();
    confirm();
    expect((await within(dialog()).findByRole('alert')).textContent).toContain(
      'agreement history is kept',
    );
    fireEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(status()).toBe('Saved');
    expect(screen.getByRole('button', { name: 'Send to sign' })).toHaveProperty('disabled', false);
  });
});
