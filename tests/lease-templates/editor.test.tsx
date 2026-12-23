// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { stateLease } from '@/lib/lease-create/state-leases';
import { finishContent } from '@/lib/lease-create/template-content';
import type { EditableTemplate, TemplateSummary } from '@/lib/lease-create/template-service';
import type { TemplateContent } from '@/lib/lease-create/templates';

const mocks = vi.hoisted(() => ({
  save: vi.fn(), publish: vi.fn(), versions: vi.fn(), version: vi.fn(),
  properties: vi.fn(), create: vi.fn(), remove: vi.fn(),
  push: vi.fn(), replace: vi.fn(), refresh: vi.fn(),
}));
vi.mock('next/navigation', () => {
  const router = { push: mocks.push, replace: mocks.replace, refresh: mocks.refresh };
  return { useRouter: () => router };
});
vi.mock('@/app/(manager)/leases/templates/actions', () => ({
  saveTemplateDraftAction: mocks.save,
  publishTemplateAction: mocks.publish,
  templateVersionsAction: mocks.versions,
  templateVersionAction: mocks.version,
  setTemplatePropertiesAction: mocks.properties,
  createTemplateAction: mocks.create,
  deleteLeaseTemplateAction: mocks.remove,
}));
import { TemplateEditor } from '@/app/(manager)/leases/templates/[id]/TemplateEditor';
import { TemplateLibrary } from '@/app/(manager)/leases/templates/TemplateLibrary';
import { ToastProvider } from '@/components/ui';

const content = (patch: Partial<TemplateContent> = {}): TemplateContent => {
  const texas = stateLease('TX');
  const items = texas.items.filter((item) => ['rent', 'deposit', 'pets', 'quiet-hours'].includes(item.id));
  return finishContent({
    ...texas,
    items: items.map((item, order) => ({ ...item, order })),
    // These four clauses state no fees.
    defaultFees: { ...texas.defaultFees, lateFee: '', returnedPaymentFee: '' },
    ...patch,
  });
};
const template = (patch: Partial<EditableTemplate> = {}): EditableTemplate => ({
  id: 't1', version: 3, published: content(), content: content(), hasDraft: false,
  revision: 7, savedAt: '2026-12-01T00:00:00.000Z', savedBy: null, usageCount: 2, ...patch,
});
const homes = [
  { id: 'p1', name: 'Oak Row', state: 'TX', defaultLeaseTemplateId: 't1' },
  { id: 'p2', name: 'Elm Court', state: 'TX', defaultLeaseTemplateId: null },
  { id: 'p3', name: 'Bay House', state: 'CA', defaultLeaseTemplateId: null },
];
const show = (value = template()) =>
  render(<ToastProvider><TemplateEditor template={value} properties={homes} /></ToastProvider>);
const status = () => screen.getAllByRole('status')[0].textContent;
const clause = (name: string) => screen.getByRole('region', { name });

beforeEach(() => {
  vi.resetAllMocks();
  Element.prototype.scrollIntoView = vi.fn();
  mocks.save.mockImplementation(async (_id, _content, revision) => ({
    revision: revision + 1, savedAt: '2026-12-02T00:00:00.000Z', hasDraft: true,
  }));
  mocks.properties.mockResolvedValue({ ok: true });
});
afterEach(cleanup);

describe('the template editor', () => {
  it('shows the lease as it reads, with named fields and no codes', () => {
    const { container } = show();
    expect(container.textContent).not.toMatch(/\{\{|\}\}|lessor|lessee/i);
    const deposit = clause('Security deposit');
    expect(within(deposit).getByRole('textbox', { name: 'Security deposit wording' }).textContent).toContain('within 30 days after');
    expect(deposit.textContent).toContain('If security deposit');
    expect(status()).toBe('Version 3');
    expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('saves by itself and publishes what was saved', async () => {
    const user = userEvent.setup();
    show();
    const title = within(clause('Rent')).getByRole('textbox', { name: 'Title of clause 1' });
    await user.type(title, ' and payment');
    expect(status()).toBe('Saving…');
    await waitFor(() => expect(status()).toBe('Draft saved'), { timeout: 3000 });
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0][2]).toBe(7);
    expect(mocks.save.mock.calls[0][1].items[0].title).toBe('Rent and payment');

    mocks.publish.mockResolvedValueOnce({
      template: template({ version: 4, revision: 9, content: mocks.save.mock.calls[0][1] }),
    });
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(status()).toBe('Version 4'));
    expect(mocks.publish).toHaveBeenCalledWith('t1', 8);
    // The next edit continues from the published revision.
    await user.type(title, '!');
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(mocks.save.mock.calls[1][2]).toBe(9);
  });

  it('will not publish unfinished clauses and goes to the first one', async () => {
    const user = userEvent.setup();
    show();
    const title = within(clause('Security deposit')).getByRole('textbox', { name: 'Title of clause 2' });
    await user.clear(title);
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(await screen.findByText('Add a title.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(title.getAttribute('aria-describedby')).toBe('title-problem-deposit');
    await user.type(title, 'Deposit');
    expect(screen.queryByText('Add a title.')).toBeNull();
  });

  it('keeps the edits on screen when saving fails, and retries', async () => {
    const user = userEvent.setup();
    mocks.save.mockRejectedValueOnce(new Error('offline'));
    show();
    await user.type(screen.getByRole('textbox', { name: 'Template name' }), ' 2');
    expect((await screen.findByRole('alert', {}, { timeout: 3000 })).textContent).toContain('Your changes could not be saved.');
    expect(status()).toBe('Not saved');
    await user.click(screen.getAllByRole('button', { name: 'Retry' })[0]);
    await waitFor(() => expect(status()).toBe('Draft saved'));
    expect((screen.getByRole('textbox', { name: 'Template name' }) as HTMLInputElement).value).toBe('Texas lease 2');
  });

  it('lets a manager choose when someone else saved first', async () => {
    const user = userEvent.setup();
    const theirs = template({ content: content({ name: 'Theirs' }), hasDraft: true, revision: 12, savedBy: 'Dana Ortiz' });
    mocks.save.mockResolvedValueOnce({ conflict: theirs });
    show();
    const name = screen.getByRole('textbox', { name: 'Template name' }) as HTMLInputElement;
    await user.type(name, ' mine');
    await screen.findByText('Dana Ortiz also changed this template', {}, { timeout: 3000 });
    await user.click(screen.getByRole('button', { name: 'Keep mine' }));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1][2]).toBe(12);

    mocks.save.mockResolvedValueOnce({ conflict: { ...theirs, revision: 20 } });
    await user.type(name, '!');
    await screen.findByRole('button', { name: 'Load theirs' }, { timeout: 3000 });
    await user.click(screen.getByRole('button', { name: 'Load theirs' }));
    expect(name.value).toBe('Theirs');
    // Their version is saved already; undo brings mine back.
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(name.value).toBe('Texas lease mine!');
  });

  it('adds, moves and removes clauses, with undo', async () => {
    const user = userEvent.setup();
    show();
    const titles = () => screen.getAllByRole('textbox', { name: /^Title of clause/ }).map((input) => (input as HTMLInputElement).value);
    await user.click(screen.getByRole('button', { name: 'Add clause' }));
    await user.type(screen.getByRole('combobox', { name: 'Search or name a new one' }), 'Garden shed{Enter}');
    expect(titles()).toEqual(['Rent', 'Security deposit', 'Pets', 'Garden shed', 'Quiet hours']);
    fireEvent.keyDown(within(clause('Garden shed')).getByRole('textbox', { name: 'Garden shed wording' }), { key: 'ArrowUp', altKey: true });
    expect(titles()).toEqual(['Rent', 'Security deposit', 'Garden shed', 'Pets', 'Quiet hours']);
    await user.click(screen.getByRole('button', { name: 'More for Garden shed' }));
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    expect(titles()).toEqual(['Rent', 'Security deposit', 'Pets', 'Quiet hours']);
    await user.click(within(screen.getByText('Garden shed deleted').closest<HTMLElement>('.toast')!).getByRole('button', { name: 'Undo' }));
    expect(titles()).toEqual(['Rent', 'Security deposit', 'Garden shed', 'Pets', 'Quiet hours']);
  });

  it('changes local values with the state and cites where they come from', async () => {
    const user = userEvent.setup();
    show();
    const period = screen.getByLabelText('Deposit returned within') as HTMLInputElement;
    expect(period.value).toBe('30 days');
    expect(screen.getAllByRole('link', { name: /Tex\. Prop\. Code/ }).length).toBeGreaterThan(0);
    await user.clear(period);
    await user.type(period, '10 days');
    expect(clause('Security deposit').textContent).toContain('within 10 days after');
    await user.click(screen.getByRole('button', { name: 'Use' }));
    expect(period.value).toBe('30 days');
    await user.selectOptions(screen.getByLabelText('State'), '');
    expect(clause('Security deposit').textContent).toContain('within the time the law requires after');
  });

  it('shows clauses that contradict each other, and what fixes them', async () => {
    const user = userEvent.setup();
    const base = content();
    const own = (id: string, title: string, body: string, order: number) =>
      ({ id, section: 'CLAUSE' as const, title, body, order, required: false, includeWhen: 'ALWAYS' as const });
    show(template({
      hasDraft: true,
      content: content({
        items: [
          ...base.items.filter((item) => item.section === 'CLAUSE'),
          own('extra', 'Move-out deposit', 'Landlord will return the deposit within 14 days after move-out.', 90),
          own('typed', 'Paying rent', 'The monthly rent is $1,500.', 91),
        ],
      }),
    }));
    // Each clause says what it disagrees with.
    const deposit = clause('Move-out deposit');
    const note = within(deposit).getByRole('note', { name: 'Conflict: Deposit return' });
    expect(note.textContent).toBe('Deposit return 14 days here 30 days Security depositIgnore');

    // Publishing stops at the list.
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    expect(mocks.publish).not.toHaveBeenCalled();
    const list = screen.getByRole('dialog', { name: 'Conflicts' });
    expect(within(list).getAllByRole('heading').map((heading) => heading.textContent)).toEqual(['Rent', 'Deposit return']);

    // A typed amount can become the lease's own field.
    await user.click(within(list).getByRole('button', { name: 'Use field' }));
    expect(clause('Paying rent').textContent).toContain('The monthly rent is Monthly rent.');
    expect(screen.getByRole('button', { name: '1 conflict' })).toBeTruthy();

    // One a manager has looked at can be set aside, and stays that way.
    await user.click(within(deposit).getByRole('button', { name: 'Ignore' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /conflict/ })).toBeNull());
    await waitFor(() => expect(status()).toBe('Draft saved'), { timeout: 3000 });
    expect(mocks.save.mock.calls.at(-1)![1].ignored).toHaveLength(1);

    mocks.publish.mockResolvedValueOnce({ template: template({ version: 4, revision: 9 }) });
    await user.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(mocks.publish).toHaveBeenCalledOnce());
  });

  it('offers the clause for a fee the lease never mentions', async () => {
    const user = userEvent.setup();
    show(template({ hasDraft: true, content: content({ defaultFees: { ...content().defaultFees, lateFee: '75' } }) }));
    await user.click(screen.getByRole('button', { name: '1 conflict' }));
    const list = screen.getByRole('dialog', { name: 'Conflicts' });
    expect(within(list).getByRole('heading').textContent).toBe('Late fee');
    await user.click(within(list).getByRole('button', { name: 'Add clause' }));
    expect(clause('Late fee')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('button', { name: /conflict/ })).toBeNull());
  });

  it('previews the lease a tenant would read', async () => {
    const user = userEvent.setup();
    const { container } = show();
    await user.click(screen.getByRole('button', { name: 'Preview' }));
    expect(container.textContent).toContain('Rent is $1,775.00 per month, due in advance on the 1st day of each month.');
    expect(screen.queryByRole('heading', { name: 'Pets' })).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Pets allowed' }));
    expect(screen.getByRole('heading', { name: 'Pets' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /wording$/ })).toBeNull();
  });

  it('restores an earlier version as an edit, under the current name', async () => {
    const user = userEvent.setup();
    const old = content({ name: 'Old name', items: content().items.slice(0, 1) });
    mocks.versions.mockResolvedValue({ versions: [
      { version: 3, name: 'Texas lease', publishedAt: '2026-12-01T10:00:00.000Z', publishedBy: 'Jordan Mills' },
      { version: 2, name: 'Old name', publishedAt: '2026-11-01T10:00:00.000Z', publishedBy: null },
    ] });
    mocks.version.mockImplementation(async (_id, version) => ({ content: version === 2 ? old : content() }));
    show();
    await user.click(screen.getByRole('button', { name: 'History' }));
    const restore = screen.getByRole('button', { name: 'Restore' }) as HTMLButtonElement;
    await user.click(await screen.findByRole('button', { name: /Version 2/ }));
    await waitFor(() => expect(restore.disabled).toBe(false));
    await user.click(restore);
    expect(screen.getAllByRole('textbox', { name: /^Title of clause/ })).toHaveLength(1);
    expect((screen.getByRole('textbox', { name: 'Template name' }) as HTMLInputElement).value).toBe('Texas lease');
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(screen.getAllByRole('textbox', { name: /^Title of clause/ })).toHaveLength(4);
  });

  it('sets which properties use it, and puts the choice back if that fails', async () => {
    const user = userEvent.setup();
    show();
    await user.click(screen.getByRole('tab', { name: 'Properties' }));
    const elm = screen.getByRole('checkbox', { name: /Elm Court/ }) as HTMLInputElement;
    await user.click(elm);
    expect(mocks.properties).toHaveBeenCalledWith('t1', ['p1', 'p2']);
    expect(elm.checked).toBe(true);
    mocks.properties.mockResolvedValueOnce({ error: 'Property not found.' });
    await user.click(screen.getByRole('checkbox', { name: /Bay House/ }));
    await screen.findByText('Property not found.');
    expect((screen.getByRole('checkbox', { name: /Bay House/ }) as HTMLInputElement).checked).toBe(false);
  });

  it('offers to modernise Lessor and Lessee wording', async () => {
    const user = userEvent.setup();
    const old = content();
    old.items[0] = { ...old.items[0], body: 'Lessee pays Lessor.' };
    show(template({ content: old, hasDraft: true }));
    await user.click(screen.getByRole('button', { name: 'Use Landlord and Tenant' }));
    expect(clause('Rent').textContent).toContain('Tenant pays Landlord.');
    expect(screen.queryByRole('button', { name: 'Use Landlord and Tenant' })).toBeNull();
  });

  it('saves before it leaves', async () => {
    const user = userEvent.setup();
    show();
    await user.type(screen.getByRole('textbox', { name: 'Template name' }), '!');
    await user.click(screen.getByRole('link', { name: 'Lease templates' }));
    await waitFor(() => expect(mocks.push).toHaveBeenCalledWith('/leases/templates'));
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  it('asks before leaving when saving is not possible', async () => {
    const user = userEvent.setup();
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close = function close() { this.open = false; };
    mocks.save.mockResolvedValue({ error: 'Your changes could not be saved.' });
    show();
    await user.type(screen.getByRole('textbox', { name: 'Template name' }), '!');
    await user.click(screen.getByRole('link', { name: 'Lease templates' }));
    await screen.findByRole('dialog', { name: 'Leave without saving?' });
    expect(mocks.push).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Leave' }));
    expect(mocks.push).toHaveBeenCalledWith('/leases/templates');
  });
});

describe('the library', () => {
  const summary = (patch: Partial<TemplateSummary>): TemplateSummary => ({
    ...content(), id: 't1', version: 3, usageCount: 2, hasDraft: false, updatedAt: '2026-12-01T00:00:00.000Z', ...patch,
  });
  const spareOne = summary({ id: 't2', name: 'Spare', state: null, version: 0, usageCount: 0, hasDraft: true });
  const library = (creating?: string, templates = [summary({}), spareOne]) =>
    render(
      <ToastProvider>
        <TemplateLibrary
          templates={templates}
          properties={homes}
          creating={creating}
        />
      </ToastProvider>,
    );
  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true; };
    HTMLDialogElement.prototype.close = function close() { this.open = false; };
  });

  it('says where each template is used and only deletes one no lease was written from', async () => {
    const user = userEvent.setup();
    library();
    const [first, spare] = within(screen.getByRole('list', { name: 'Lease templates' })).getAllByRole('listitem');
    expect(first.textContent).toContain('Version 3');
    expect(first.textContent).toContain('2 leases');
    expect(first.textContent).toContain('1 property');
    expect(spare.textContent).toContain('Not published');
    const kept = within(first).getByRole('button', { name: 'Delete In 2 leases', hidden: true });
    expect((kept as HTMLButtonElement).disabled).toBe(true);
    mocks.remove.mockResolvedValueOnce({ ok: true });
    await user.click(screen.getByRole('button', { name: 'More for Spare' }));
    await user.click(within(spare).getAllByRole('button', { name: 'Delete' })[0]);
    await user.click(within(screen.getByRole('dialog', { name: 'Delete Spare?' })).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(mocks.remove).toHaveBeenCalledWith('t2'));
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it('says which properties lose their template before deleting it', async () => {
    const user = userEvent.setup();
    library(undefined, [summary({ usageCount: 0 })]);
    await user.click(screen.getByRole('button', { name: /^More for / }));
    await user.click(screen.getAllByRole('button', { name: 'Delete' })[0]);
    expect(screen.getByRole('dialog', { name: /^Delete / }).textContent).toContain(
      '1 property uses it and switches to another template.',
    );
  });

  it('starts from the manager’s own state and uses it for their homes there', async () => {
    const user = userEvent.setup();
    mocks.create.mockResolvedValue({ id: 'new1' });
    library('1');
    const dialog = screen.getByRole('dialog', { name: 'New template' });
    expect((within(dialog).getByRole('radio', { name: /^Texas\s?2 properties/ }) as HTMLInputElement).checked).toBe(true);
    expect(within(dialog).getByRole('region', { name: 'Preview' }).textContent).toContain('Texas law');
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(mocks.create).toHaveBeenCalledWith({ kind: 'state', state: 'TX' }, ['p1', 'p2']);
    expect(mocks.push).toHaveBeenCalledWith('/leases/templates/new1');
  });

  it('opens on the state whose plate was picked', async () => {
    const user = userEvent.setup();
    mocks.create.mockResolvedValue({ id: 'new3' });
    library('NY');
    expect(screen.getByRole('link', { name: 'New York' }).getAttribute('href')).toBe('/leases/templates?new=NY');
    expect(within(screen.getByRole('region', { name: 'State leases' })).getAllByRole('link')).toHaveLength(51);
    const dialog = screen.getByRole('dialog', { name: 'New template' });
    expect((within(dialog).getByRole('radio', { name: 'New York' }) as HTMLInputElement).checked).toBe(true);
    await user.click(within(dialog).getByRole('button', { name: 'Create' }));
    expect(mocks.create).toHaveBeenCalledWith({ kind: 'state', state: 'NY' }, []);
  });

  it('finds any state by name', async () => {
    const user = userEvent.setup();
    mocks.create.mockResolvedValue({ id: 'new2' });
    library('1');
    await user.type(screen.getByRole('searchbox', { name: 'Search states and templates' }), 'verm{Enter}');
    expect(mocks.create).toHaveBeenCalledWith({ kind: 'state', state: 'VT' }, []);
  });
});
