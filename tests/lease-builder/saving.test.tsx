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
vi.mock('@/components/upload', () => ({ FileUploader: () => <div>Upload files</div> }));

import { LeaseBuilder } from '@/components/lease-builder/LeaseBuilder';
import { STEP } from '@/lib/lease-create/types';
import { browserParts, builderProps, leaseDraft, savedAgain, tenant, withTenant } from './fixture';

const status = () => screen.getByRole('status').textContent;
const becomes = (text: string) =>
  waitFor(() => expect(status()).toBe(text), { timeout: 3000 });
const startDate = () => screen.getByLabelText('Start date') as HTMLInputElement;
const setStart = (value: string) => fireEvent.change(startDate(), { target: { value } });
const title = (name: string) => screen.getByRole('heading', { level: 2, name });
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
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
  it('saves by itself and moves focus to the title of the next step', async () => {
    render(<LeaseBuilder {...builderProps()} />);
    setStart('2035-02-01');
    expect(status()).toBe('Saving…');
    await becomes('Draft saved');
    expect(mocks.save.mock.calls[0][0]).toMatchObject({
      leaseId: 'draft-synthetic',
      basedOn: '2034-12-01T00:00:00.000Z',
      draft: { startDate: '2035-02-01', endDate: '2036-01-31' },
    });
    press('Continue');
    expect(document.activeElement).toBe(title('Rent'));
    expect(screen.getByRole('button', { name: 'Term, done' })).toBeTruthy();
    await becomes('Draft saved');
    // The next save builds on the last one.
    expect(mocks.save.mock.calls[1][0]).toMatchObject({
      step: STEP.rent,
      furthestStep: STEP.rent,
      basedOn: savedAgain.savedAt,
    });
  });

  it('stores a new lease once it has dates and gives the page its address', async () => {
    render(<LeaseBuilder {...builderProps({ leaseId: null, savedAt: null })} />);
    expect(status()).toBe('Not saved yet');
    expect(screen.queryByRole('button', { name: /Delete draft/ })).toBeNull();
    setStart('');
    expect(status()).toBe('Not saved yet');
    setStart('2035-03-01');
    await becomes('Draft saved');
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.save.mock.calls[0][0].leaseId).toBeNull();
    expect(window.history.replaceState).toHaveBeenCalledWith(
      null,
      '',
      '/leases/new?draft=draft-synthetic',
    );
    expect(screen.getByRole('button', { name: /Delete draft/ })).toBeTruthy();
  });

  it('leaves nothing behind when a new lease was only looked at', async () => {
    render(<LeaseBuilder {...builderProps({ leaseId: null, savedAt: null })} />);
    fireEvent.click(screen.getByRole('link', { name: 'Back to property leases' }));
    await waitFor(() =>
      expect(assign).toHaveBeenCalledWith('/properties/property-synthetic/leases'),
    );
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('keeps what was typed when a save fails and tries again', async () => {
    mocks.save.mockRejectedValueOnce(new Error('connection lost'));
    render(<LeaseBuilder {...builderProps()} />);
    setStart('2035-03-01');
    await becomes('Not saved');
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('Your changes could not be saved.');
    expect(startDate().value).toBe('2035-03-01');
    fireEvent.click(within(alert).getByRole('button', { name: 'Retry' }));
    await becomes('Draft saved');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(mocks.save.mock.calls[1][0].draft.startDate).toBe('2035-03-01');
  });

  it('saves before Save and exit leaves', async () => {
    render(<LeaseBuilder {...builderProps()} />);
    setStart('2035-04-01');
    press('Save and exit');
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/leases?tab=drafts'));
    expect(mocks.save.mock.calls[0][0].draft.startDate).toBe('2035-04-01');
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
    render(<LeaseBuilder {...builderProps()} />);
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
    await becomes('Draft saved');
    expect(mocks.save.mock.calls[1][0]).toMatchObject({
      basedOn: theirs.savedAt,
      draft: { startDate: '2035-05-02' },
    });
  });

  it('loads theirs', async () => {
    await collide();
    press('Load theirs');
    expect(startDate().value).toBe('2035-06-01');
    await becomes('Draft saved');
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('what is still missing', () => {
  it('stays on the step, names the problem and moves focus to the field', () => {
    const draft = leaseDraft({ monthlyRent: '' });
    render(<LeaseBuilder {...builderProps({ draft, step: STEP.rent })} />);
    // Nothing is pointed out before it has been tried.
    const rent = screen.getByLabelText('Monthly rent');
    expect(rent.getAttribute('aria-invalid')).toBeNull();
    press('Continue');
    expect(title('Rent')).toBeTruthy();
    expect(rent.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(rent);
    expect(document.getElementById(rent.getAttribute('aria-describedby')!)?.textContent).toBe(
      'Enter a monthly rent greater than zero.',
    );
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('refuses dates that overlap another lease of the home', () => {
    const taken = [{ startDate: '2034-06-01', endDate: '2035-05-31' }];
    render(<LeaseBuilder {...builderProps({ taken })} />);
    press('Continue');
    expect(document.activeElement).toBe(startDate());
    expect(screen.getByText('Already leased June 1, 2034 to May 31, 2035.')).toBeTruthy();
    setStart('2035-06-01');
    press('Continue');
    expect(title('Rent')).toBeTruthy();
  });
});

describe('deleting the draft', () => {
  const trigger = () =>
    screen.getByRole('button', { name: 'Delete draft lease for Synthetic Court · Unit 2' });
  const files = [
    { id: 'file', name: 'Addendum.pdf', sizeBytes: 1000, kind: 'ADDENDUM' as const },
  ];

  it('names the tenant, the files and the lease that stays, and Cancel changes nothing', async () => {
    const user = userEvent.setup();
    const draft = leaseDraft(withTenant);
    render(<LeaseBuilder {...builderProps({ draft, files, renewId: 'lease-source' })} />);
    await user.click(trigger());
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('Delete draft lease for Synthetic Court · Unit 2?');
    expect(dialog.textContent).toContain(
      `Deletes the draft for ${tenant.name} and its uploaded file. The current lease stays active.`,
    );
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    await user.keyboard('{Enter}');
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(mocks.remove).not.toHaveBeenCalled();
  });

  it('holds every write while a confirmed delete is under way', async () => {
    // Success redirects on the server, so the action does not settle while the page is up. It is
    // settled at the end only because React entangles pending actions across later tests.
    let settle: (value: unknown) => void = () => {};
    mocks.remove.mockReturnValue(new Promise((resolve) => (settle = resolve)));
    const user = userEvent.setup();
    render(<LeaseBuilder {...builderProps({ furthestStep: STEP.rent })} />);
    // Typed a moment before, so its save would have come after the delete.
    setStart('2035-07-01');
    await user.click(trigger());
    await user.click(screen.getByRole('button', { name: 'Delete draft' }));
    expect(Object.fromEntries(mocks.remove.mock.calls[0][1] as FormData)).toEqual({
      leaseId: 'draft-synthetic',
      returnTo: 'leases',
    });
    await becomes('Deleting…');
    for (const name of ['Save and exit', 'Continue', 'Back', 'Rent, done'])
      expect(screen.getByRole('button', { name })).toHaveProperty('disabled', true);
    await new Promise((resolve) => setTimeout(resolve, 900));
    expect(mocks.save).not.toHaveBeenCalled();
    settle({ message: 'This draft is no longer open.' });
    // It was not deleted after all, so nothing typed is lost.
    await becomes('Draft saved');
    expect(mocks.save.mock.calls[0][0].draft.startDate).toBe('2035-07-01');
  });

  it('keeps a refusal in the dialog and leaves the lease usable', async () => {
    mocks.remove.mockResolvedValue({
      message: 'This draft has been sent for signature, so its agreement history is kept.',
    });
    const user = userEvent.setup();
    render(<LeaseBuilder {...builderProps()} />);
    await user.click(trigger());
    await user.click(screen.getByRole('button', { name: 'Delete draft' }));
    expect((await screen.findByRole('alert')).textContent).toContain('agreement history is kept');
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(status()).toBe('Draft saved');
    expect(screen.getByRole('button', { name: 'Continue' })).toHaveProperty('disabled', false);
  });
});
