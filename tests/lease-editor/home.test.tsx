// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { HomeChoices } from '@/lib/leases/home';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  homes: vi.fn<(leaseId: string) => Promise<HomeChoices | null>>(),
  change: vi.fn<(leaseId: string, form: FormData) => Promise<unknown>>(),
}));
vi.mock('@/app/(manager)/leases/new/actions', () => ({
  saveLeaseDraftAction: mocks.save,
  startLeaseAction: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/home-actions', () => ({
  homesToChooseAction: mocks.homes,
  changeHomeAction: mocks.change,
}));
vi.mock('@/app/(manager)/leases/actions', () => ({ deleteDraftLeaseAction: vi.fn() }));
vi.mock('@/app/(manager)/owners/actions', () => ({ chooseOwnerAction: vi.fn() }));
vi.mock('@/components/upload', () => ({ FileUploader: () => <div>Upload files</div> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { LeaseEditor, type LeaseEditorProps } from '@/components/lease-editor/LeaseEditor';
import { ToastProvider } from '@/components/ui';
import { pressButton } from '../press';
import { browserParts, editorProps, leaseDraft, savedAgain, withTenant } from './fixture';

const show = (overrides: Partial<LeaseEditorProps> = {}) =>
  render(
    <ToastProvider>
      <LeaseEditor {...editorProps(overrides)} />
    </ToastProvider>,
  );
const fresh = { leaseId: null, savedAt: null };
const start = () => screen.getByLabelText<HTMLInputElement>('Starts');
const setStart = (value: string) => fireEvent.change(start(), { target: { value } });
const change = () => fireEvent.click(screen.getByRole('button', { name: 'Change home' }));
const dialog = () => screen.findByRole('dialog', { name: 'Change home' });
const choose = async (id: string) => {
  const box = await dialog();
  await within(box).findByRole('option', { name: 'Oak Row 7 · Vacant' });
  fireEvent.change(within(box).getByLabelText('Home'), { target: { value: id } });
  await pressButton('Save', box);
};
let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  mocks.save.mockResolvedValue(savedAgain);
  mocks.change.mockResolvedValue({ saved: true });
  const oak = {
    ...{ id: 'unit-oak', name: 'Oak Row 7', who: 'Vacant', problem: null, swap: null },
    ...{ signed: false, sent: false, rentCents: null },
  };
  mocks.homes.mockResolvedValue({
    from: 'Synthetic Court 2',
    buildings: [{ id: 'oak', name: 'Oak Row', homes: [oak] }],
    rent: null,
  });
  assign = vi.fn();
  const search = '?property=property-synthetic&unit=unit-synthetic&applicant=ana&from=2035-01-01';
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, search, assign },
  });
  vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
});
afterEach(cleanup);

describe('the home of a lease that is being written', () => {
  it('is chosen again for one that was only looked at, with what it was opened with', async () => {
    show(fresh);
    change();
    await waitFor(() => expect(assign).toHaveBeenCalledOnce());
    // Without a home in the address, an applicant would bring back the one they applied for.
    expect(assign).toHaveBeenCalledWith('/leases/new?unit=&applicant=ana&from=2035-01-01');
    expect(mocks.save).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'Change home' })).toBeNull();
  });

  it('changes with everything that was entered', async () => {
    show({ ...fresh, draft: leaseDraft(withTenant) });
    setStart('2035-02-01');
    change();
    await choose('unit-oak');
    // Stored first: the server takes along what it has.
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0][0].draft.startDate).toBe('2035-02-01');
    expect(mocks.save.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.homes.mock.invocationCallOrder[0],
    );
    expect(mocks.homes).toHaveBeenCalledExactlyOnceWith('draft-synthetic');
    await waitFor(() => expect(assign).toHaveBeenCalledOnce());
    expect(assign).toHaveBeenCalledWith('/leases/new?draft=draft-synthetic');
    const [leaseId, form] = mocks.change.mock.lastCall!;
    expect([leaseId, form.get('home')]).toEqual(['draft-synthetic', 'unit-oak']);
    // The page is on its way, so nothing more is written here.
    expect(screen.queryByRole('dialog', { name: 'Change home' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Send to sign' })).toHaveProperty('disabled', true);
  });

  it('changes for a draft as it was opened, and for one that was sent before', async () => {
    for (const sent of [false, true]) {
      show({ sent });
      change();
      expect((await dialog()).textContent).toContain('Synthetic Court 2');
      expect(mocks.homes).toHaveBeenLastCalledWith('draft-synthetic');
      cleanup();
    }
    expect(mocks.save).not.toHaveBeenCalled();
  });

  it('can’t change before there are dates to store it with, or while it can’t be stored', async () => {
    show(fresh);
    setStart('');
    change();
    expect(document.activeElement).toBe(start());
    expect(start().getAttribute('aria-invalid')).toBe('true');
    mocks.save.mockRejectedValue(new Error('connection lost'));
    setStart('2035-02-01');
    change();
    await screen.findByText('Your changes could not be saved.');
    cleanup();
    // Nor does one that is stored already leave what was entered since behind.
    show();
    setStart('2035-03-01');
    change();
    await screen.findByText('Your changes could not be saved.');
    expect(mocks.homes).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('stays for a renewal, which goes where the lease before it is', () => {
    show({ renewId: 'lease-source' });
    expect(screen.queryByRole('button', { name: 'Change home', hidden: true })).toBeNull();
  });
});
