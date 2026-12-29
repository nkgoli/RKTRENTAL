// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { MaintenanceEditorData } from '@/lib/maintenance/editor';

const toast = vi.hoisted(() => ({ success: vi.fn(), push: vi.fn(), error: vi.fn() }));
const mocks = vi.hoisted(() => ({
  refresh: vi.fn(),
  load: vi.fn(),
  removal: vi.fn(),
  erase: vi.fn(),
}));
vi.mock('@/components/ui/Toast', () => ({ useToast: () => toast }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/components/shell/go', async (original) => ({
  ...(await original<typeof import('@/components/shell/go')>()),
  load: mocks.load,
}));
vi.mock('@/lib/local-day', () => ({ localToday: () => '2026-10-21' }));
vi.mock('@/app/(manager)/maintenance/actions', () => ({
  saveCommentAction: vi.fn(),
  deleteCommentAction: vi.fn(),
  loadRepairRemovalAction: mocks.removal,
  deleteRepairAction: mocks.erase,
}));
import { MaintenanceEditor } from '@/components/maintenance/MaintenanceEditor';
import { FREE } from '@/lib/storage/acts';
import type { RepairBuilding } from '@/lib/maintenance/where';
import { pressButton } from '../press';

const initial: MaintenanceEditorData = {
  id: 'request',
  title: 'Kitchen sink leak',
  description: 'Water beneath the sink.',
  priority: 'NORMAL',
  status: 'NEW',
  createdAt: '2026-10-20T12:00:00.000Z',
  updatedAt: '2026-10-21T12:00:00.000Z',
  reportedOn: '2026-10-20',
  finishedOn: null,
  bookedFor: null,
  propertyId: 'property',
  property: { id: 'property', name: 'Test Court' },
  unit: { id: 'unit', number: '4B', isImplicit: false },
  vendorId: null,
  vendorName: null,
  vendor: null,
  photos: [],
  events: [],
  reporter: null,
  hears: null,
  entered: true,
};
const alex = { id: 'alex', name: 'Alex Rivera' };
const kim = { id: 'kim', name: 'Kim Park' };
const buildings: RepairBuilding[] = [
  {
    ...{ id: 'house', name: '18 Elm Street', whole: false },
    homes: [{ id: 'elm', name: '18 Elm Street', tenants: [kim] }],
  },
  {
    ...{ id: 'property', name: 'Test Court', whole: true },
    homes: [
      { id: 'unit', name: 'Test Court · Unit 4B', tenants: [alex] },
      { id: 'next', name: 'Test Court · Unit 4C', tenants: [] },
    ],
  },
];
const vendor = {
  id: 'vendor',
  name: 'Test Plumbing',
  trade: 'Plumbing',
  phone: null,
  email: null,
};
const draft = {
  title: 'Repair the kitchen sink',
  description: 'Water is pooling. Please call before entry.',
  priority: 'URGENT' as const,
  status: 'IN_PROGRESS' as const,
  vendor: 'Test Plumbing',
};
const labels = {
  title: 'Title',
  description: 'Description',
  priority: 'Priority',
  status: 'Status',
  vendor: 'Vendor',
};
const fetchMock = vi.fn();
const response = (body: unknown) => ({ ok: true, json: async () => body });
const saved = (values: Partial<MaintenanceEditorData> = {}): MaintenanceEditorData => ({
  ...initial,
  ...{ ...draft, vendorId: vendor.id, vendor },
  vendorName: vendor.name,
  updatedAt: '2026-10-21T12:05:00.000Z',
  ...values,
});
const editForm = () => screen.getByRole('form', { name: 'Edit repair' });
const commentForm = () => screen.getByRole('form', { name: 'Add comment' });
const getValue = (label: string) =>
  (screen.getByLabelText(label) as HTMLInputElement | HTMLSelectElement).value;
const posted = (index = 0) => fetchMock.mock.calls[index][1].body as FormData;
const editor = (record: Partial<MaintenanceEditorData> = {}) => (
  <MaintenanceEditor
    initial={{ ...initial, ...record }}
    buildings={buildings}
    vendors={[vendor]}
    returnTo="/properties/property/maintenance?unit=unit"
  />
);
const renderEditor = (record: Partial<MaintenanceEditorData> = {}) => render(editor(record));
/** Changes one field after the other. */
const fill = (values: Record<string, string>) => {
  for (const [name, value] of Object.entries(values))
    fireEvent.change(screen.getByLabelText(name), { target: { value } });
};
const labelsOf = () =>
  [...editForm().querySelectorAll('.field-label')].map(({ textContent }) => textContent);
const save = async () => {
  const before = fetchMock.mock.calls.length;
  await pressButton('Save changes');
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(before + 1));
};
const requestRecord = () => within(screen.getByRole('region', { name: 'Record' }));
function stage(values = draft) {
  for (const [key, value] of Object.entries(values)) {
    fireEvent.change(screen.getByLabelText(labels[key as keyof typeof labels]), {
      target: { value },
    });
  }
}
function expectDraft() {
  for (const [key, value] of Object.entries(draft)) {
    expect(getValue(labels[key as keyof typeof labels])).toBe(value);
  }
  expect(screen.getByText('Unsaved changes')).toBeTruthy();
}
function deferResponse() {
  let resolve!: (result: ReturnType<typeof response>) => void;
  fetchMock.mockImplementationOnce(
    () => new Promise<ReturnType<typeof response>>((done) => (resolve = done)),
  );
  return async (body: unknown) => {
    await act(async () => resolve(response(body)));
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  fetchMock.mockReset();
  vi.stubEnv('TZ', 'America/Chicago');
  vi.stubGlobal('fetch', fetchMock);
  Object.defineProperty(URL, 'createObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(() => 'blob:selected-photo'),
  });
  Object.defineProperty(URL, 'revokeObjectURL', {
    configurable: true,
    writable: true,
    value: vi.fn(),
  });
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('dedicated maintenance editor workflow', () => {
  it('populates saved fields and submits details, assignment and status in one scoped save', async () => {
    fetchMock.mockResolvedValue(response({ message: 'Repair saved.', request: saved() }));
    renderEditor();
    expect(getValue('Title')).toBe(initial.title);
    expect(getValue('Description')).toBe(initial.description);
    expect(getValue('Priority')).toBe(initial.priority);
    expect(getValue('Status')).toBe(initial.status);
    expect(getValue('Vendor')).toBe('');
    expect(getValue('Location')).toBe('unit:unit');
    expect(
      screen
        .getAllByRole('button', { name: 'Save changes' })
        .every((button) => (button as HTMLButtonElement).disabled),
    ).toBe(true);
    stage();
    fireEvent.submit(editForm());
    await screen.findByText('Repair saved.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('/maintenance/request/edit/data');
    expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    expect(Object.fromEntries(posted())).toEqual({
      ...draft,
      place: 'unit:unit',
      bookedFor: '',
      tenantId: '',
      reportedOn: '2026-10-20',
      operation: 'save',
      updatedAt: initial.updatedAt,
    });
    expect(screen.getByText('All changes saved')).toBeTruthy();
    expect(toast.success).toHaveBeenCalledExactlyOnceWith('Repair saved.');
  });

  it('puts right who reported a request a manager entered, and when', async () => {
    renderEditor();
    // Nobody told of it, so there is no more to say than the form does.
    expect(screen.queryByRole('region', { name: 'Record' })).toBeNull();
    expect(getValue('Reported by')).toBe('');
    expect(getValue('Date reported')).toBe('2026-10-20');
    fireEvent.change(screen.getByLabelText('Reported by'), { target: { value: 'alex' } });
    fireEvent.change(screen.getByLabelText('Date reported'), { target: { value: '2026-10-18' } });
    expect(screen.getByText('Unsaved changes')).toBeTruthy();
    fetchMock.mockResolvedValue(
      response({
        message: 'Repair saved.',
        request: {
          ...initial,
          createdAt: '2026-10-18T12:00:00.000Z',
          reportedOn: '2026-10-18',
          reporter: { id: 'alex', name: 'Alex Rivera' },
        },
      }),
    );
    fireEvent.submit(editForm());
    await screen.findByText('Repair saved.');
    expect(posted().get('tenantId')).toBe('alex');
    expect(posted().get('reportedOn')).toBe('2026-10-18');
    expect(requestRecord().getByRole('link', { name: 'Alex Rivera' }).getAttribute('href')).toBe(
      '/tenants/alex',
    );
    expect(requestRecord().getByText('Oct 18, 2026')).toBeTruthy();
    expect(screen.getByText('All changes saved')).toBeTruthy();
  });

  it('leaves what a tenant sent as the tenant sent it', () => {
    renderEditor({ entered: false, reporter: { id: 'alex', name: 'Alex Rivera' } });
    expect(screen.queryByLabelText('Reported by')).toBeNull();
    expect(screen.queryByLabelText('Date reported')).toBeNull();
    expect(requestRecord().getByRole('link', { name: 'Alex Rivera' })).toBeTruthy();
    // They sent it at a certain moment.
    expect(requestRecord().getByText(/^Oct 20, 2026, 7:00\sAM$/)).toBeTruthy();
  });

  it('retains staged fields across a posted comment and uses the original edit revision', async () => {
    const comment = 'Vendor can visit after 2 PM.';
    fetchMock.mockResolvedValueOnce(
      response({
        message: 'Comment added.',
        request: {
          ...initial,
          events: [
            {
              id: 'comment',
              kind: 'COMMENT',
              body: comment,
              createdAt: '2026-10-21T12:02:00.000Z',
              editedAt: null,
              fromStatus: null,
              toStatus: null,
              actor: { name: 'Test Manager', role: 'MANAGER' },
              correctable: true,
            },
          ],
        },
      }),
    );
    renderEditor();
    stage();
    fireEvent.change(screen.getByLabelText('Add a comment'), { target: { value: comment } });
    fireEvent.submit(commentForm());
    await screen.findByText('Comment added.');
    expectDraft();
    expect(screen.getByText(comment)).toBeTruthy();
    expect(screen.getByText('Test Manager')).toBeTruthy();
    expect(getValue('Add a comment')).toBe('');
    expect(Object.fromEntries(posted())).toEqual({ operation: 'comment', comment });
    fetchMock.mockResolvedValueOnce(response({ message: 'Repair saved.', request: saved() }));
    fireEvent.submit(editForm());
    await screen.findByText('Repair saved.');
    expect(posted(1).get('updatedAt')).toBe(initial.updatedAt);
    expect(posted(1).get('vendor')).toBe(draft.vendor);
    expect(posted(1).get('status')).toBe(draft.status);
  });

  it('says who a comment goes to', () => {
    renderEditor({ reporter: { id: 'alex', name: 'Alex Rivera' }, hears: 'Alex Rivera' });
    expect(screen.getByLabelText('Comment to Alex')).toBeTruthy();
    expect(screen.queryByLabelText('Add a comment')).toBeNull();
  });
  it('adopts newer server fields after an immediate action only when the editor is clean', async () => {
    fetchMock.mockResolvedValueOnce(response({ message: 'Comment added.', request: saved() }));
    renderEditor();
    fireEvent.change(screen.getByLabelText('Add a comment'), { target: { value: 'An update' } });
    fireEvent.submit(commentForm());
    await screen.findByText('Comment added.');
    expect(getValue('Title')).toBe(draft.title);
    expect(getValue('Status')).toBe(draft.status);
    expect(screen.getByText('All changes saved')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: 'Next edit' } });
    fetchMock.mockResolvedValueOnce(
      response({ message: 'Repair saved.', request: saved({ title: 'Next edit' }) }),
    );
    fireEvent.submit(editForm());
    await screen.findByText('Repair saved.');
    expect(posted(1).get('updatedAt')).toBe(saved().updatedAt);
  });

  it.each(['server', 'network'])(
    'retains the comment and all staged fields on %s failure',
    async (failure) => {
      if (failure === 'server')
        fetchMock.mockResolvedValue(response({ error: 'Comment could not be saved.' }));
      else fetchMock.mockRejectedValue(new Error('Connection interrupted'));
      renderEditor();
      stage();
      fireEvent.change(screen.getByLabelText('Add a comment'), {
        target: { value: 'Keep this update' },
      });
      fireEvent.submit(commentForm());
      await waitFor(() => expect(screen.getByRole('alert')).toBe(document.activeElement));
      expectDraft();
      expect(getValue('Add a comment')).toBe('Keep this update');
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(toast.success).not.toHaveBeenCalled();
    },
  );

  it('prevents repeated saves and competing immediate actions while a save is pending', async () => {
    const finish = deferResponse();
    renderEditor();
    stage();
    fireEvent.change(screen.getByLabelText('Add a comment'), {
      target: { value: 'Unposted update' },
    });
    fireEvent.submit(editForm());
    fireEvent.submit(editForm());
    fireEvent.submit(commentForm());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(editForm().getAttribute('aria-busy')).toBe('true');
    await finish({ message: 'Repair saved.', request: saved() });
    await screen.findByText('Repair saved.');
    expect(getValue('Add a comment')).toBe('Unposted update');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('prevents a repeated comment submission from posting twice', async () => {
    const finish = deferResponse();
    renderEditor();
    stage();
    fireEvent.change(screen.getByLabelText('Add a comment'), { target: { value: 'One update' } });
    fireEvent.submit(commentForm());
    fireEvent.submit(commentForm());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await finish({ message: 'Comment added.', request: initial });
    await screen.findByText('Comment added.');
    expectDraft();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retains all values and focuses the error when saving fails', async () => {
    fetchMock.mockResolvedValue(response({ error: 'This repair changed since you opened it.' }));
    renderEditor();
    stage();
    fireEvent.submit(editForm());
    await waitFor(() => expect(screen.getByRole('alert')).toBe(document.activeElement));
    expect(screen.getByRole('alert').textContent).toBe('This repair changed since you opened it.');
    expectDraft();
    expect(
      screen
        .getAllByRole('button', { name: 'Save changes' })
        .every((button) => !(button as HTMLButtonElement).disabled),
    ).toBe(true);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it('focuses inline title validation before sending any request', () => {
    renderEditor();
    stage();
    fireEvent.change(screen.getByLabelText('Title'), { target: { value: '   ' } });
    fireEvent.submit(editForm());
    const title = screen.getByLabelText('Title');
    expect(title).toBe(document.activeElement);
    expect(title.getAttribute('aria-invalid')).toBe('true');
    expect(document.getElementById(title.getAttribute('aria-describedby')!)!.textContent).toBe(
      'Enter a title.',
    );
    expect(getValue('Description')).toBe(draft.description);
    expect(getValue('Vendor')).toBe(draft.vendor);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('allows declining cancellation, then sends one combined save after confirmation', async () => {
    const finish = deferResponse();
    renderEditor();
    stage();
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'CANCELLED' } });
    fireEvent.submit(editForm());
    const firstDialog = screen.getByRole('dialog', { name: 'Cancel this repair?' });
    expect(within(firstDialog).getByRole('button', { name: 'Cancel' })).toBe(
      document.activeElement,
    );
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.click(within(firstDialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(getValue('Status')).toBe('CANCELLED');
    expect(getValue('Title')).toBe(draft.title);
    expect(fetchMock).not.toHaveBeenCalled();
    fireEvent.submit(editForm());
    const confirm = within(screen.getByRole('dialog', { name: 'Cancel this repair?' })).getByRole(
      'button',
      { name: 'Save and cancel repair' },
    );
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(posted().get('status')).toBe('CANCELLED');
    expect(posted().get('title')).toBe(draft.title);
    expect(posted().get('vendor')).toBe(draft.vendor);
    await finish({ message: 'Repair saved.', request: saved({ status: 'CANCELLED' }) });
    await screen.findByText('Repair saved.');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps unsaved fields and an unposted comment when discarding is declined', () => {
    renderEditor();
    stage();
    fireEvent.change(screen.getByLabelText('Add a comment'), {
      target: { value: 'Unposted update' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Cancel' })[0]);
    const dialog = screen.getByRole('dialog', { name: 'Discard unsaved changes?' });
    expect(within(dialog).getByText('Comments and photos you added are kept.')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expectDraft();
    expect(getValue('Add a comment')).toBe('Unposted update');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('intercepts browser Back with unsaved changes and keeps the draft when staying', () => {
    window.history.replaceState({ editor: true }, '', '/maintenance/request/edit');
    const push = vi.spyOn(window.history, 'pushState');
    renderEditor();
    stage();
    fireEvent.change(screen.getByLabelText('Add a comment'), {
      target: { value: 'Unposted update' },
    });
    fireEvent.change(screen.getByLabelText('Choose repair photo'), {
      target: { files: [new File(['photo'], 'repair.png', { type: 'image/png' })] },
    });
    expect(screen.getByText('repair.png')).toBeTruthy();
    // The browser has already moved to the previous entry when popstate fires.
    window.history.pushState({ list: true }, '', '/maintenance');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const dialog = screen.getByRole('dialog', { name: 'Discard unsaved changes?' });
    expect(push).toHaveBeenCalledWith(
      expect.anything(),
      '',
      'http://localhost:3000/maintenance/request/edit',
    );
    expect(window.location.pathname).toBe('/maintenance/request/edit');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expectDraft();
    expect(getValue('Add a comment')).toBe('Unposted update');
    expect(screen.getByText('repair.png')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('protects a selected photo even when no field changed', () => {
    window.history.replaceState({ editor: true }, '', '/maintenance/request/edit');
    renderEditor();
    fireEvent.change(screen.getByLabelText('Choose repair photo'), {
      target: { files: [new File(['photo'], 'repair.png', { type: 'image/png' })] },
    });
    expect(screen.getByText('repair.png')).toBeTruthy();
    window.history.pushState({ list: true }, '', '/maintenance');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const dialog = screen.getByRole('dialog', { name: 'Discard unsaved changes?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('repair.png')).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('navigates to the intended destination after confirming a browser Back discard', () => {
    window.history.replaceState({ editor: true }, '', '/maintenance/request/edit');
    const back = vi.spyOn(window.history, 'back').mockImplementation(() => {});
    renderEditor();
    stage();
    window.history.pushState({ list: true }, '', '/maintenance');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    const dialog = screen.getByRole('dialog', { name: 'Discard unsaved changes?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Discard changes' }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('leaves clean browser Back/Forward to the router', () => {
    window.history.replaceState({ editor: true }, '', '/maintenance/request/edit');
    const push = vi.spyOn(window.history, 'pushState');
    let reached = false;
    const listener = () => {
      reached = true;
    };
    window.addEventListener('popstate', listener);
    renderEditor();
    window.history.pushState({ list: true }, '', '/maintenance');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(reached).toBe(true);
    expect(push).not.toHaveBeenCalledWith(
      expect.anything(),
      '',
      'http://localhost:3000/maintenance/request/edit',
    );
    window.removeEventListener('popstate', listener);
  });

  it('blocks browser Back while an action is pending and keeps the draft', async () => {
    window.history.replaceState({ editor: true }, '', '/maintenance/request/edit');
    const finish = deferResponse();
    renderEditor();
    stage();
    fireEvent.submit(editForm());
    expect(editForm().getAttribute('aria-busy')).toBe('true');
    window.history.pushState({ list: true }, '', '/maintenance');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(toast.push).toHaveBeenCalledWith({
      message: 'Wait for the current action to finish before leaving.',
      tone: 'info',
    });
    expect(window.location.pathname).toBe('/maintenance/request/edit');
    expectDraft();
    await finish({ message: 'Repair saved.', request: saved() });
    await screen.findByText('Repair saved.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    // Once the save settles the editor is clean, so Back is no longer intercepted.
    window.history.pushState({ list: true }, '', '/maintenance');
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('what can be put right about a repair', () => {
  const answers = (record: Partial<MaintenanceEditorData>) =>
    fetchMock.mockResolvedValueOnce(
      response({ message: 'Repair saved.', request: { ...initial, ...record } }),
    );

  it('is the vendor, whose name alone makes it assigned, and who can be taken off again', async () => {
    renderEditor();
    expect(screen.queryByRole('link', { name: '(512) 555-0142' })).toBeNull();
    fill({ Vendor: ' test plumbing' });
    expect(getValue('Status')).toBe('ASSIGNED');
    // How to reach them stands right there.
    expect(screen.getByText('Plumbing')).toBeTruthy();
    fill({ Vendor: '' });
    expect(getValue('Status')).toBe('NEW');
    expect(screen.queryByText('Plumbing')).toBeNull();
    expect(screen.getByText('All changes saved')).toBeTruthy();
    cleanup();
    // They go by the name on the list, whatever they were called at first.
    renderEditor({ ...{ status: 'ASSIGNED', vendor }, vendorName: 'T. Plumbing' });
    expect(getValue('Vendor')).toBe('Test Plumbing');
    fill({ Vendor: '' });
    answers({});
    await save();
    expect([posted().get('vendor'), posted().get('status')]).toEqual(['', 'NEW']);
  });

  it('is the day somebody comes, or the day it was finished', async () => {
    renderEditor({ status: 'ASSIGNED', bookedFor: '2026-10-23' });
    expect(getValue('Booked for')).toBe('2026-10-23');
    fill({ Status: 'DONE' });
    expect(screen.queryByLabelText('Booked for')).toBeNull();
    expect(getValue('Finished on')).toBe('2026-10-21');
    fill({ 'Finished on': '2026-10-19' });
    answers({ status: 'DONE', finishedOn: '2026-10-19' });
    await save();
    // The day it was booked for stays as it was.
    expect(posted().has('bookedFor')).toBe(false);
    expect(posted().get('finishedOn')).toBe('2026-10-19');
    await screen.findByText('All changes saved');
    fill({ Status: 'CANCELLED' });
    for (const day of ['Booked for', 'Finished on'])
      expect(screen.queryByLabelText(day)).toBeNull();
    expect(labelsOf().slice(-3)).toEqual(['Status', 'Priority', 'Vendor']);
  });

  it('is where it is, also in another building, where somebody else can have told of it', async () => {
    renderEditor({ reporter: alex, status: 'ASSIGNED' });
    expect(getValue('Reported by')).toBe('alex');
    // Still their building.
    fill({ Location: 'property:property' });
    expect(getValue('Reported by')).toBe('alex');
    fill({ Location: 'unit:elm' });
    expect(getValue('Reported by')).toBe('');
    fill({ 'Reported by': 'kim' });
    const elm = { id: 'house', name: '18 Elm Street' };
    answers({
      ...{ propertyId: 'house', property: elm, reporter: kim },
      unit: { id: 'elm', number: 'Whole property', isImplicit: true },
    });
    await save();
    expect([posted().get('place'), posted().get('tenantId')]).toEqual(['unit:elm', 'kim']);
    await screen.findByText('All changes saved');
    expect(getValue('Location')).toBe('unit:elm');
    expect(requestRecord().getByRole('link', { name: 'Kim Park' })).toBeTruthy();
  });

  it('is saved without whoever can’t have told of it there', async () => {
    renderEditor({ reporter: alex });
    fill({ Location: 'unit:elm' });
    answers({});
    await save();
    expect([posted().get('place'), posted().get('tenantId')]).toEqual(['unit:elm', '']);
  });

  it('keeps whoever told of it, also once they have moved out', () => {
    const olive = { id: 'olive', name: 'Olive Reed' };
    renderEditor({ reporter: olive });
    expect(getValue('Reported by')).toBe('olive');
    fill({ Location: 'unit:next' });
    expect(getValue('Reported by')).toBe('olive');
    // They never lived there.
    fill({ Location: 'unit:elm' });
    expect(getValue('Reported by')).toBe('');
    fill({ Location: 'unit:unit' });
    expect(getValue('Reported by')).toBe('olive');
    expect(screen.getByText('All changes saved')).toBeTruthy();
  });

  it('says at a field what is wrong with it, and goes there', async () => {
    renderEditor({ status: 'ASSIGNED' });
    fill({ 'Booked for': '2030-10-23' });
    fetchMock.mockResolvedValueOnce(response({ error: 'Check the year.', field: 'bookedFor' }));
    await save();
    const day = screen.getByLabelText('Booked for');
    await waitFor(() => expect(day).toBe(document.activeElement));
    expect(screen.getByRole('alert').textContent).toBe('Check the year.');
    expect(day.getAttribute('aria-describedby')).toBe(screen.getByRole('alert').id);
    fill({ 'Booked for': '2026-10-23' });
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('what is changed beside the form', () => {
  const photo = {
    createdAt: '2026-10-21T12:02:00.000Z',
    file: {
      ...{ id: 'photo', name: 'sink.png', kind: 'PHOTO', mimeType: 'image/png', caption: null },
      ...{ place: 'unit:unit', acts: { ...FREE, ofRepair: true } },
    },
  };

  it('shows without losing what isn’t saved yet', () => {
    const { rerender } = renderEditor({ photos: [photo] });
    expect(screen.getByRole('button', { name: 'Preview sink.png' })).toBeTruthy();
    fill({ Title: 'My own words' });
    rerender(editor({ updatedAt: '2026-10-21T12:09:00.000Z', title: 'Somebody else’s' }));
    expect(screen.queryByRole('button', { name: 'Preview sink.png' })).toBeNull();
    expect(getValue('Title')).toBe('My own words');
    // What comes late says nothing new.
    rerender(editor({ photos: [photo] }));
    expect(screen.queryByRole('button', { name: 'Preview sink.png' })).toBeNull();
  });

  it('brings a form that nobody has changed up to date', async () => {
    const { rerender } = renderEditor();
    rerender(editor({ updatedAt: '2026-10-21T12:09:00.000Z', title: 'Somebody else’s' }));
    expect(getValue('Title')).toBe('Somebody else’s');
    expect(screen.getByText('All changes saved')).toBeTruthy();
    fill({ Title: 'Mine' });
    fetchMock.mockResolvedValue(response({ message: 'Repair saved.', request: saved() }));
    await save();
    expect(posted().get('updatedAt')).toBe('2026-10-21T12:09:00.000Z');
  });

  it('takes back the word that something worked, once the page has moved on', async () => {
    fetchMock.mockResolvedValue(response({ message: 'Comment added.', request: initial }));
    const { rerender } = renderEditor();
    fill({ 'Add a comment': 'Called them' });
    fireEvent.submit(commentForm());
    await screen.findByText('Comment added.');
    rerender(editor({ updatedAt: '2026-10-21T12:09:00.000Z' }));
    expect(screen.queryByText('Comment added.')).toBeNull();
    // What went wrong stays to be read.
    fetchMock.mockRejectedValue(new Error('offline'));
    fill({ 'Add a comment': 'Called again' });
    fireEvent.submit(commentForm());
    await screen.findByRole('alert');
    rerender(editor({ updatedAt: '2026-10-21T12:10:00.000Z' }));
    expect(screen.getByRole('alert').textContent).toContain('Could not confirm this action.');
  });

  it('is cancelled where it can’t be deleted, unless it is that already', async () => {
    mocks.removal.mockResolvedValue({ kept: 'Alex Rivera reported it', gone: [] });
    const told = async (status: MaintenanceEditorData['status']) => {
      cleanup();
      renderEditor({ status, reporter: alex, entered: false });
      await pressButton('Delete repair');
      const dialog = await screen.findByRole('dialog');
      return dialog.querySelector('.dialog-description')!.textContent;
    };
    const stays = 'Alex Rivera reported it, so it stays on record.';
    expect(await told('NEW')).toBe(`${stays} Set its status to Cancelled instead.`);
    expect(await told('CANCELLED')).toBe(stays);
  });

  it('is gone with the repair, and nobody is asked about what they had typed', async () => {
    mocks.removal.mockResolvedValue({ kept: null, gone: [] });
    mocks.erase.mockResolvedValue({ deleted: true });
    renderEditor();
    fill({ Title: 'Never mind' });
    await pressButton('Delete repair');
    await pressButton('Delete repair', await screen.findByRole('dialog'));
    await waitFor(() =>
      expect(mocks.load).toHaveBeenCalledExactlyOnceWith(
        '/properties/property/maintenance?unit=unit',
      ),
    );
    const leaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(false);
  });
});

describe('before the page has loaded its script', () => {
  it('keeps what somebody has typed by then', async () => {
    const page = document.body.appendChild(document.createElement('div'));
    const { renderToString } = await import('react-dom/server');
    page.innerHTML = renderToString(editor({ description: 'Water\nbeneath' }));
    const set = (name: string, value: string) => {
      const field = page.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
      field.value = value;
    };
    set('vendor', 'Al');
    set('comment', 'Al comes on Monday.');
    render(editor({ description: 'Water\nbeneath' }), { container: page, hydrate: true });
    // Somebody is on it now, and the rest is as it was.
    expect([getValue('Vendor'), getValue('Status')]).toEqual(['Al', 'ASSIGNED']);
    expect(getValue('Add a comment')).toBe('Al comes on Monday.');
    fetchMock.mockResolvedValue(response({ message: 'Repair saved.', request: saved() }));
    await save();
    expect(posted().get('description')).toBe('Water\nbeneath');
    cleanup();
    page.remove();
  });

  it('takes lines that were broken in another way for no change', () => {
    renderEditor({ description: 'Water\r\nbeneath' });
    expect(getValue('Description')).toBe('Water\nbeneath');
    expect(screen.getByText('All changes saved')).toBeTruthy();
  });
});
