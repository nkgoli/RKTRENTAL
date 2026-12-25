// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({ save: vi.fn(), add: vi.fn() }));
vi.mock('@/app/(manager)/leases/new/actions', () => ({
  saveLeaseDraftAction: mocks.save,
  startLeaseAction: vi.fn(),
  newTenantAction: mocks.add,
}));
vi.mock('@/app/(manager)/leases/actions', () => ({ deleteDraftLeaseAction: vi.fn() }));
vi.mock('@/app/(manager)/owners/actions', () => ({ chooseOwnerAction: vi.fn() }));
vi.mock('@/components/upload', () => ({ FileUploader: () => <div>Upload files</div> }));

import { LeaseEditor, type LeaseEditorProps } from '@/components/lease-editor/LeaseEditor';
import { ToastProvider } from '@/components/ui';
import { browserParts, editorProps, leaseDraft, savedAgain, tenant } from './fixture';

const applicants = [
  {
    id: 'app-promoted',
    name: tenant.name,
    email: tenant.email,
    status: 'Approved',
    tenantId: tenant.id,
  },
  {
    id: 'app-new',
    name: 'Pending Applicant',
    email: 'pending@example.test',
    status: 'Approved',
  },
];
const show = (overrides: Partial<LeaseEditorProps> = {}) =>
  render(
    <ToastProvider>
      <LeaseEditor {...editorProps({ applicants, ...overrides })} />
    </ToastProvider>,
  );

const scoped = '/applications?propertyId=property-synthetic&unitId=unit-synthetic';
const review = "Review Pending Applicant's application";
const link = (name: string) => screen.getByRole('link', { name });
const search = () => screen.getByRole('searchbox', { name: 'Search tenants by name or email' });
const selected = () => screen.getByRole('list', { name: 'Selected tenants' });
const primary = (name: string) => screen.getByRole('radio', { name: `Primary tenant: ${name}` });
const paper = () => screen.getByRole('article').textContent;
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
});
afterEach(cleanup);

describe('whoever never applied', () => {
  const add = (name: string) => screen.getByRole('button', { name });
  const form = () => screen.getByRole('form', { name: 'New tenant' });
  const field = (name: string) => within(form()).getByLabelText<HTMLInputElement>(name);
  const robin = { id: 'robin', name: 'Robin Vale', email: 'robin@example.test' };

  it('is written down right here, and is on the lease at once', async () => {
    const user = userEvent.setup();
    mocks.add.mockResolvedValue({ tenant: robin });
    show();
    await user.type(search(), 'Robin Vale');
    expect(screen.getByText('No matches')).toBeTruthy();
    await user.click(add('New tenant'));
    // What was searched for need not be typed again.
    expect(field('Name').value).toBe('Robin Vale');
    expect(document.activeElement).toBe(field('Name'));
    await user.type(field('Email'), robin.email);
    await user.type(field('Phone'), '(512) 555-0142');
    await user.click(add('Add tenant'));
    expect(await within(selected()).findByText('Robin Vale')).toBeTruthy();
    expect(Object.fromEntries(mocks.add.mock.lastCall![0])).toEqual({
      name: 'Robin Vale',
      email: robin.email,
      phone: '(512) 555-0142',
    });
    expect(paper()).toContain('Austin, TX 78701 to Robin Vale.');
    expect(screen.queryByRole('form')).toBeNull();
    expect(document.activeElement).toBe(add('Add a tenant'));
    // The rest of the lease goes on knowing them.
    await user.click(add('Remove Robin Vale'));
    await user.type(search(), 'robin@{Enter}');
    expect(within(selected()).getByText('Robin Vale')).toBeTruthy();
  });

  it('is asked for at once where nobody is a tenant yet', async () => {
    const user = userEvent.setup();
    mocks.add.mockResolvedValueOnce({ errors: { name: 'Enter a name.' } });
    mocks.add.mockResolvedValueOnce({ tenant: robin });
    const { container } = show({ tenants: [], applicants: [] });
    expect(container.querySelector('a[href*="/tenants"]')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    // There is nothing to go back to.
    expect(within(form()).queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(document.activeElement).not.toBe(field('Name'));
    await user.click(add('Add tenant'));
    await waitFor(() => expect(document.activeElement).toBe(field('Name')));
    expect(field('Name').getAttribute('aria-invalid')).toBe('true');
    expect(within(form()).getByText('Enter a name.')).toBeTruthy();
    await user.type(field('Name'), 'Robin Vale');
    await user.click(add('Add tenant'));
    expect(await within(selected()).findByText('Robin Vale')).toBeTruthy();
  });

  it('keeps what was typed when it can’t be saved, and can be left again', async () => {
    const user = userEvent.setup();
    mocks.add.mockRejectedValueOnce(new Error('offline'));
    show();
    await user.type(search(), 'robin@example.test');
    await user.click(add('New tenant'));
    expect([field('Name').value, field('Email').value]).toEqual(['', 'robin@example.test']);
    await user.type(field('Name'), 'Robin');
    await user.click(add('Add tenant'));
    expect((await within(form()).findByRole('alert')).textContent).toBe(
      'The tenant could not be added. Try again.',
    );
    expect(field('Name').value).toBe('Robin');
    await user.click(add('Cancel'));
    expect(screen.queryByRole('form')).toBeNull();
    expect(document.activeElement).toBe(search());
  });
});

describe('applicants come through Applications', () => {
  it('scopes Applications links to the property and unit', () => {
    show();
    expect(link('Applications').getAttribute('href')).toBe(scoped);
    expect(link(review).getAttribute('href')).toBe(
      `${scoped}&applicant=app-new#selected-applicant`,
    );
  });

  it('keeps applicants distinct from tenants until promotion', () => {
    show();
    const listed = within(screen.getByRole('list', { name: 'Applicants' }));
    // Only who was promoted can be added.
    expect(listed.queryByRole('button', { name: 'Pending Applicant' })).toBeNull();
    fireEvent.click(listed.getByRole('button', { name: tenant.name }));
    expect(within(selected()).getByText(tenant.name)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain(tenant.name);
    // The lease names them at once.
    expect(paper()).toContain(`Austin, TX 78701 to ${tenant.name}.`);
    expect(screen.queryByRole('list', { name: 'Applicants' })).toBeNull();
  });

  it('saves the lease before leaving for Applications', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: tenant.name }));
    fireEvent.click(link('Applications'));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(scoped));
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        leaseId: 'draft-synthetic',
        draft: expect.objectContaining({ tenantIds: [tenant.id], primaryTenantId: tenant.id }),
      }),
    );
  });

  it('stores a new lease on the way, and asks for the dates it needs for that', async () => {
    show({ leaseId: null, savedAt: null, draft: leaseDraft({ startDate: '' }) });
    vi.spyOn(window.history, 'replaceState').mockImplementation(() => {});
    fireEvent.click(link('Applications'));
    const starts = screen.getByLabelText('Starts');
    await waitFor(() => expect(document.activeElement).toBe(starts));
    expect(starts.getAttribute('aria-invalid')).toBe('true');
    expect(assign).not.toHaveBeenCalled();
    fireEvent.change(starts, { target: { value: '2035-02-01' } });
    fireEvent.click(link('Applications'));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(scoped));
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it('asks before leaving when the save fails', async () => {
    mocks.save.mockResolvedValue({ error: 'Could not save.' });
    show();
    fireEvent.change(screen.getByLabelText('Starts'), { target: { value: '2035-02-01' } });
    fireEvent.click(link(review));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not save.');
    expect(assign).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave' }));
    expect(assign).toHaveBeenCalledWith(`${scoped}&applicant=app-new#selected-applicant`);
  });

  it('leaves modified clicks to the browser so a new tab keeps the lease open', () => {
    show();
    fireEvent.click(link('Applications'), { ctrlKey: true });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });

  it('says why an applicant the lease was started for isn’t on it', () => {
    show({ notice: 'Pending Applicant isn’t a tenant yet.', noticeApplicantId: 'app-new' });
    const note = within(screen.getByRole('note'));
    expect(note.getByText('Pending Applicant isn’t a tenant yet.')).toBeTruthy();
    expect(note.getByRole('link', { name: 'Review application' }).getAttribute('href')).toBe(
      `${scoped}&applicant=app-new#selected-applicant`,
    );
  });
});

describe('choosing tenants', () => {
  const crowd = Array.from({ length: 41 }, (_, index) => ({
    id: `t${index}`,
    name: `Tenant ${index}`,
    email: `person${index}@example.test`,
  }));

  it('lists eight matches at most, and keeps the keyboard’s place', async () => {
    const user = userEvent.setup();
    show({ tenants: crowd, applicants: [] });
    const matches = () => screen.queryByRole('list', { name: 'Matching tenants' });
    expect(matches()).toBeNull();
    await user.type(search(), 'Tenant');
    expect(within(matches()!).getAllByRole('button')).toHaveLength(8);
    expect(within(matches()!).getByText('33 more')).toBeTruthy();
    await user.click(within(matches()!).getByRole('button', { name: 'Tenant 0' }));
    expect(matches()).toBeNull();
    expect(within(selected()).getByText('Tenant 0')).toBeTruthy();
    // The search made room for the way to add another.
    const more = screen.getByRole('button', { name: 'Add a tenant' });
    expect(document.activeElement).toBe(more);
    await user.click(more);
    expect(document.activeElement).toBe(search());
    await user.type(search(), 'person0@');
    // Who is on the lease isn't offered again.
    expect(screen.getByText('No matches')).toBeTruthy();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('searchbox')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Remove Tenant 0' }));
    expect(document.activeElement).toBe(search());
  });

  it('adds the only match on Enter and asks who is primary once there are two', async () => {
    const user = userEvent.setup();
    show({ tenants: crowd, applicants: [] });
    await user.type(search(), 'person7@{Enter}');
    expect(within(selected()).getByText('Tenant 7')).toBeTruthy();
    // One tenant is the primary tenant.
    expect(screen.queryByRole('radio', { name: /Primary tenant/ })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add a tenant' }));
    await user.type(search(), 'person12@{Enter}');
    expect(primary('Tenant 7')).toHaveProperty('checked', true);
    await user.click(primary('Tenant 12'));
    // The primary tenant is named first.
    expect(paper()).toContain('Tenant 12 and Tenant 7');
    await user.click(screen.getByRole('button', { name: 'Remove Tenant 12' }));
    expect(screen.queryByRole('radio', { name: /Primary tenant/ })).toBeNull();
    expect(selected().textContent).toContain('Tenant 7');
  });

  it('refuses a tenant among the other occupants at once', async () => {
    show({ draft: leaseDraft({ tenantIds: [tenant.id], tenantNames: tenant.name }) });
    const others = screen.getByLabelText('Other occupants');
    fireEvent.change(others, { target: { value: `Mia Lee, ${tenant.name}` } });
    expect(others.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText(`${tenant.name} is already a tenant.`)).toBeTruthy();
  });

  it('shows a few applicants first', async () => {
    const user = userEvent.setup();
    const many = Array.from({ length: 9 }, (_, index) => ({
      id: `a${index}`,
      name: `Applicant ${index}`,
      email: `a${index}@example.test`,
      status: 'Approved',
    }));
    show({ applicants: many });
    expect(screen.getAllByText('Approved')).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: 'Show 5 more' }));
    expect(screen.getAllByText('Approved')).toHaveLength(9);
  });
});
