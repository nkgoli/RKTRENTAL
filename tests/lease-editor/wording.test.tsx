// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  start: vi.fn(),
  template: vi.fn(),
  state: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/new/actions', () => ({
  saveLeaseDraftAction: mocks.save,
  startLeaseAction: mocks.start,
  saveTemplateFromDraftAction: mocks.template,
  addStateTemplateAction: mocks.state,
}));
vi.mock('@/app/(manager)/leases/actions', () => ({ deleteDraftLeaseAction: vi.fn() }));
vi.mock('@/app/(manager)/owners/actions', () => ({ chooseOwnerAction: vi.fn() }));
vi.mock('@/components/upload', () => ({ FileUploader: () => <div>Upload files</div> }));

import { LeaseEditor, type LeaseEditorProps } from '@/components/lease-editor/LeaseEditor';
import { ToastProvider } from '@/components/ui';
import type { TemplateItem } from '@/lib/lease-create/templates';
import { smallLease } from '../lease-create/small-lease';
import { browserParts, editorProps, leaseDraft, savedAgain, tenant, withTenant } from './fixture';

const clause = (id: string, title: string, body: string): TemplateItem => ({
  id,
  title,
  body,
  section: 'CLAUSE',
  order: 0,
  required: false,
  includeWhen: 'ALWAYS',
});
const aquariums = clause(
  'aquariums',
  'Aquariums',
  'No aquariums over {{aquarium_gallons}} gallons.',
);
const lateRent = clause('late-rent', 'Late rent', 'Tenant will pay a late fee of $90.');

const show = (extra: TemplateItem[], overrides: Partial<LeaseEditorProps> = {}) => {
  const template = smallLease(extra);
  const draft = leaseDraft({ ...withTenant, template });
  return render(
    <ToastProvider>
      <LeaseEditor {...editorProps({ draft, templates: [template], ...overrides })} />
    </ToastProvider>,
  );
};
const paper = () => within(screen.getByRole('article'));
const wording = (title: string) => paper().getByRole('textbox', { name: `${title} wording` });
const gone = (title: string) =>
  expect(paper().queryByRole('textbox', { name: `${title} wording` })).toBeNull();
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
/** The dialog that sends the lease only opens once nothing is left to do. */
const sending = () => screen.queryByRole('dialog', { name: 'Send to sign' });
/** The tools of the clause being worked on. */
const openMenu = (name: string) => {
  fireEvent.pointerDown(wording(name));
  press(`More for ${name}`);
};
const removeClause = (name: string) => {
  openMenu(name);
  press('Remove');
};
const undoIn = (message: string) =>
  fireEvent.click(
    within(screen.getByText(message).closest<HTMLElement>('.toast')!).getByRole('button', {
      name: 'Undo',
    }),
  );

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  mocks.save.mockResolvedValue(savedAgain);
});
afterEach(cleanup);

describe('the wording', () => {
  it('reads as the lease will, with the lease’s own values', () => {
    const { container } = show([]);
    expect(wording('Rent').textContent).toBe('Rent is $1,600.00 per month.');
    expect(wording('Premises').textContent).toContain(tenant.name);
    expect(container.textContent).not.toMatch(/\{\{|\}\}|lessor|lessee/i);
  });

  it('fills a blank without losing the caret, and sending leads to it first', async () => {
    const user = userEvent.setup();
    show([aquariums]);
    // Nothing is pointed out before somebody tries.
    expect(screen.queryByRole('region', { name: 'To finish' })).toBeNull();
    press('Send to sign');
    expect(sending()).toBeNull();
    const gallons = screen.getByRole('textbox', { name: 'Aquarium limit (gallons)' });
    expect(document.activeElement).toBe(gallons);
    expect(screen.getByRole('region', { name: 'To finish' }).textContent).toContain(
      'Missing: Aquarium limit (gallons).',
    );
    await user.type(gallons, '25');
    expect(gallons).toHaveProperty('value', '25');
    expect(document.activeElement).toBe(gallons);
    expect(wording('Aquariums').textContent).toBe('No aquariums over 25 gallons.');
    expect(screen.queryByRole('region', { name: 'To finish' })).toBeNull();
    press('Send to sign');
    expect(sending()).toBeTruthy();
  });

  it('changes a value of the wording where it stands', async () => {
    const user = userEvent.setup();
    show([aquariums]);
    const value = () => wording('Aquariums').querySelector<HTMLElement>('[data-field]')!;
    await user.click(value());
    const card = screen.getByRole('dialog', { name: 'Aquarium limit (gallons)' });
    await user.type(within(card).getByRole('textbox'), '40{Enter}');
    expect(wording('Aquariums').textContent).toBe('No aquariums over 40 gallons.');
    expect(screen.queryByRole('dialog', { name: 'Aquarium limit (gallons)' })).toBeNull();
  });

  it('will not send while two terms contradict each other', () => {
    show([lateRent]);
    press('Send to sign');
    expect(sending()).toBeNull();
    const card = screen.getByRole('region', { name: 'Conflicts' });
    expect(card.textContent).toContain('Late fee');
    expect(card.textContent).toContain('$75.00');
    expect(card.textContent).toContain('$90');
    // One click makes the second clause follow the lease.
    fireEvent.click(within(card).getByRole('button', { name: 'Use field' }));
    expect(wording('Late rent').textContent).toBe('Tenant will pay a late fee of $75.00.');
    expect(screen.queryByRole('region', { name: 'Conflicts' })).toBeNull();
    press('Send to sign');
    expect(sending()).toBeTruthy();
  });

  it('removes a clause on this lease only, with a way back', () => {
    show([aquariums]);
    expect(screen.getByRole('region', { name: 'To fill in' })).toBeTruthy();
    removeClause('Aquariums');
    gone('Aquariums');
    // Its blank went with it.
    expect(screen.queryByRole('region', { name: 'To fill in' })).toBeNull();
    undoIn('Aquariums removed');
    expect(wording('Aquariums')).toBeTruthy();
  });

  it('undoes and redoes what was typed', () => {
    show([aquariums]);
    expect(button('Undo')).toHaveProperty('disabled', true);
    const title = paper().getByDisplayValue('Aquariums');
    fireEvent.change(title, { target: { value: 'Fish tanks' } });
    expect(wording('Fish tanks')).toBeTruthy();
    press('Undo');
    expect(wording('Aquariums')).toBeTruthy();
    expect(button('Undo')).toHaveProperty('disabled', true);
    press('Redo');
    expect(wording('Fish tanks')).toBeTruthy();
    expect(button('Redo')).toHaveProperty('disabled', true);
  });

  it('leads back to the answer a clause comes from, and keeps what the lease charges', () => {
    show([
      { ...clause('no-pets', 'No pets', 'Tenant may not keep a pet.'), includeWhen: 'NO_PETS' },
    ]);
    openMenu('Late fee');
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    press('Change setting');
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Late fee' }));
    openMenu('No pets');
    expect(button('Remove')).toBeTruthy();
    press('Change setting');
    expect(document.activeElement).toBe(screen.getByRole('switch', { name: 'Pets' }));
  });

  it('switches to the lease written for the home’s state, and back', async () => {
    const texas = { ...smallLease(), id: 'texas', name: 'Texas lease', state: 'TX' };
    mocks.state.mockResolvedValue({ template: texas });
    show([aquariums]);
    const chosen = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Name' }).value;
    press('Use Texas lease');
    await screen.findByText('Texas lease applied');
    expect(mocks.state).toHaveBeenCalledWith('TX');
    expect(chosen()).toBe('texas');
    expect(screen.queryByRole('button', { name: 'Use Texas lease' })).toBeNull();
    gone('Aquariums');
    undoIn('Texas lease applied');
    expect(chosen()).toBe('small-lease');
    expect(wording('Aquariums')).toBeTruthy();
  });

  it('keeps this lease’s wording as a template', async () => {
    const user = userEvent.setup();
    show([aquariums]);
    expect(screen.queryByRole('button', { name: 'Save as template' })).toBeNull();
    removeClause('Aquariums');
    press('Save as template');
    const dialog = screen.getByRole('dialog', { name: 'Save as template' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByText('Enter a name.')).toBeTruthy();
    expect(mocks.template).not.toHaveBeenCalled();
    mocks.template.mockResolvedValue({ template: { ...smallLease(), name: 'No aquariums' } });
    await user.type(within(dialog).getByRole('textbox', { name: 'Name' }), 'No aquariums{Enter}');
    expect(await screen.findByText('No aquariums saved')).toBeTruthy();
    expect(mocks.template.mock.calls[0][0]).toMatchObject({
      name: 'No aquariums',
      draft: { termOverrides: { aquariums: { included: false } } },
    });
  });

  it('takes every change back to the template at once, and can undo that', () => {
    show([aquariums, lateRent]);
    expect(screen.queryByRole('button', { name: 'Reset to template' })).toBeNull();
    removeClause('Aquariums');
    removeClause('Late rent');
    press('Reset to template');
    expect(wording('Aquariums')).toBeTruthy();
    expect(wording('Late rent')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset to template' })).toBeNull();
    undoIn('Back to the template’s wording');
    gone('Aquariums');
    gone('Late rent');
  });
});
