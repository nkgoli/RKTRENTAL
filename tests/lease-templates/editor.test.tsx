// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  cleanup,
  createEvent,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  publish: vi.fn(),
  versions: vi.fn(),
  version: vi.fn(),
  choose: vi.fn(),
  load: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/templates/actions', () => ({
  saveTemplateDraftAction: mocks.save,
  publishTemplateAction: mocks.publish,
  templateVersionsAction: mocks.versions,
  templateVersionAction: mocks.version,
  chooseTemplatesAction: mocks.choose,
  loadTemplatesAction: mocks.load,
}));

import { TemplateEditor } from '@/components/template-editor/TemplateEditor';
import { ToastProvider } from '@/components/ui';
import { browserParts, pageButton as button } from '../lease-editor/fixture';
import { content, homes, template, written } from './fixture';

const show = (value = template()) =>
  render(
    <ToastProvider>
      <TemplateEditor template={value} properties={homes} />
    </ToastProvider>,
  );
const assign = vi.fn();
/** How it stands, in the bar. */
const status = () => screen.getAllByRole('status')[0].textContent;
const clause = (name: string) => screen.getByRole('region', { name });
const wording = (title: string) => screen.getByRole('textbox', { name: `${title} wording` });
const titleOf = (name: string) => within(clause(name)).getByRole('textbox', { name: /^Title/ });
const titles = () =>
  screen
    .getAllByRole<HTMLInputElement>('textbox', { name: /^Title of clause/ })
    .map(({ value }) => value);
/** A control beside the paper. */
const field = (label: string) =>
  within(screen.getByRole('complementary', { name: 'Terms' })).getByLabelText<HTMLInputElement>(
    label,
  );
/** Beside the paper; the ones that open over the page are dialogs. */
const part = (name: string) => screen.getByRole('region', { name });
const menu = async (user: ReturnType<typeof userEvent.setup>, entry: string) => {
  await user.click(screen.getByLabelText('More'));
  await user.click(within(screen.getByLabelText('More').closest('details')!).getByText(entry));
};

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, assign },
  });
  mocks.save.mockImplementation(async (_id, _content, revision) => ({
    revision: revision + 1,
    savedAt: '2026-12-02T00:00:00.000Z',
    hasDraft: true,
  }));
  mocks.choose.mockResolvedValue({ ok: true });
  mocks.load.mockResolvedValue({ templates: [], properties: homes, standardId: 't0' });
});
afterEach(cleanup);

describe('the template editor', () => {
  it('shows the lease as it reads, with named fields and no codes', () => {
    const { container } = show();
    expect(container.textContent).not.toMatch(/\{\{|\}\}|lessor|lessee/i);
    expect(screen.getByRole('heading', { level: 1, name: 'Texas lease Texas' })).toBe(
      document.activeElement,
    );
    expect(wording('Security deposit').textContent).toContain('within 30 days after');
    expect(clause('Security deposit').textContent).toContain('If security deposit');
    // What every lease has in common is in the wording; what each has of its own is named.
    expect(wording('Rent').textContent).toContain(
      'Rent is Monthly rent per month, due in advance on the 1st day',
    );
    expect(status()).toBe('Saved');
    // Nothing to publish, so it can be used.
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Use' }).getAttribute('href')).toBe(
      '/leases/new?template=t1',
    );
  });

  it('asks a new one for its name first', () => {
    show(
      template({
        version: 0,
        hasDraft: true,
        published: null,
        content: content({ name: 'Untitled lease 2', items: [] }),
      }),
    );
    expect(document.activeElement).toBe(field('Name'));
    expect(field('Name').selectionEnd).toBe('Untitled lease 2'.length);
    // An empty page says nothing about what it leaves out.
    expect(screen.queryByRole('region', { name: 'Conflicts' })).toBeNull();
    expect(screen.queryByText('Versions')).toBeNull();
    fireEvent.click(button('Publish'));
    expect(
      within(part('To finish'))
        .getAllByRole('button')
        .map((one) => one.textContent),
    ).toEqual(['Add at least one clause.']);
    expect(document.activeElement).toBe(button('Add clause'));
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('saves by itself and publishes what was saved', async () => {
    const user = userEvent.setup();
    show();
    await user.type(titleOf('Rent'), ' and payment');
    expect(status()).toBe('Saving…');
    await waitFor(() => expect(status()).toBe('Saved'), { timeout: 3000 });
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0][2]).toBe(7);
    expect(mocks.save.mock.calls[0][1].items[0].title).toBe('Rent and payment');
    expect(screen.queryByRole('link', { name: 'Use' })).toBeNull();

    mocks.publish.mockResolvedValueOnce({
      template: template({ version: 4, revision: 9, content: mocks.save.mock.calls[0][1] }),
    });
    await user.click(button('Publish'));
    await screen.findByText('Version 4 published');
    expect(mocks.publish).toHaveBeenCalledWith('t1', 8);
    expect(screen.getByRole('link', { name: 'Use' })).toBeTruthy();
    // The next edit continues from the published revision.
    await user.type(titleOf('Rent and payment'), '!');
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(mocks.save.mock.calls[1][2]).toBe(9);
  });

  it('publishes what was typed a moment ago', async () => {
    const user = userEvent.setup();
    show();
    mocks.publish.mockImplementation(async (_id, revision) => ({
      template: template({
        version: 4,
        revision: revision + 1,
        content: mocks.save.mock.calls.at(-1)![1],
      }),
    }));
    await user.type(titleOf('Rent'), ' due');
    await user.click(button('Publish'));
    await screen.findByText('Version 4 published');
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.save.mock.calls[0][1].items[0].title).toBe('Rent due');
    expect(mocks.publish).toHaveBeenCalledWith('t1', 8);
  });

  it('will not publish unfinished clauses and goes to the first one', async () => {
    const user = userEvent.setup();
    show();
    const title = titleOf('Security deposit');
    await user.clear(title);
    await user.click(button('Publish'));
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(await screen.findByText('Add a title.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(title));
    expect(title.getAttribute('aria-describedby')).toBe('title-problem-deposit');
    const [first] = within(part('To finish')).getAllByRole('button');
    expect(first.textContent).toBe('Clause 2: Add a title.');
    await user.type(title, 'Deposit');
    expect(screen.queryByText('Add a title.')).toBeNull();
    expect(screen.queryByRole('region', { name: 'To finish' })).toBeNull();
  });

  it('leads to a usual term that is not an amount', async () => {
    const user = userEvent.setup();
    show();
    await user.type(field('Late fee'), 'some');
    await user.click(button('Publish'));
    expect(within(part('To finish')).getByRole('button').textContent).toBe(
      'Late fee: Enter a valid amount.',
    );
    expect(document.activeElement).toBe(field('Late fee'));
    expect(field('Late fee').getAttribute('aria-invalid')).toBe('true');
    expect(mocks.publish).not.toHaveBeenCalled();
  });

  it('keeps the edits on screen when saving fails, and retries', async () => {
    const user = userEvent.setup();
    mocks.save.mockRejectedValueOnce(new Error('offline'));
    show();
    await user.type(field('Name'), ' 2');
    const alert = await screen.findByRole('alert', {}, { timeout: 3000 });
    expect(alert.textContent).toContain('Your changes could not be saved.');
    expect(status()).toBe('Not saved');
    await user.click(within(alert).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(status()).toBe('Saved'));
    expect(field('Name').value).toBe('Texas lease 2');
  });

  it('lets a manager choose when someone else saved first', async () => {
    const user = userEvent.setup();
    const theirs = template({
      content: content({ name: 'Theirs' }),
      hasDraft: true,
      revision: 12,
      savedBy: 'Dana Ortiz',
    });
    mocks.save.mockResolvedValueOnce({ conflict: theirs });
    show();
    await user.type(field('Name'), ' mine');
    await screen.findByText('Dana Ortiz also changed this template', {}, { timeout: 3000 });
    await user.click(button('Keep mine'));
    await waitFor(() => expect(mocks.save).toHaveBeenCalledTimes(2));
    expect(mocks.save.mock.calls[1][2]).toBe(12);

    mocks.save.mockResolvedValueOnce({ conflict: { ...theirs, revision: 20 } });
    await user.type(field('Name'), '!');
    await user.click(await screen.findByRole('button', { name: 'Load theirs' }, { timeout: 3000 }));
    expect(field('Name').value).toBe('Theirs');
    // Their version is saved already; undo brings mine back.
    await user.click(button('Undo'));
    expect(field('Name').value).toBe('Texas lease mine!');
  });

  it('adds, moves and removes clauses, with undo', async () => {
    const user = userEvent.setup();
    show();
    await user.click(button('Add clause'));
    await user.type(
      screen.getByRole('combobox', { name: 'Search or name a new one' }),
      'Garden shed{Enter}',
    );
    expect(titles()).toEqual(['Rent', 'Security deposit', 'Pets', 'Garden shed', 'Quiet hours']);
    fireEvent.keyDown(wording('Garden shed'), { key: 'ArrowUp', altKey: true });
    expect(titles()).toEqual(['Rent', 'Security deposit', 'Garden shed', 'Pets', 'Quiet hours']);
    await user.click(button('More for Garden shed'));
    await user.click(button('Delete'));
    expect(titles()).toEqual(['Rent', 'Security deposit', 'Pets', 'Quiet hours']);
    const toast = screen.getByText('Garden shed deleted').closest<HTMLElement>('.toast')!;
    await user.click(within(toast).getByRole('button', { name: 'Undo' }));
    expect(titles()).toEqual(['Rent', 'Security deposit', 'Garden shed', 'Pets', 'Quiet hours']);
  });

  it('shows clauses that contradict each other, and what fixes them', async () => {
    const user = userEvent.setup();
    const { items } = content();
    show(
      template({
        hasDraft: true,
        content: content({
          items: [
            ...items.filter((item) => item.section === 'CLAUSE'),
            written(
              'extra',
              'Move-out deposit',
              'Landlord will return the deposit within 14 days after move-out.',
            ),
            { ...written('typed', 'Paying rent', 'The monthly rent is $1,500.'), order: 91 },
          ],
        }),
      }),
    );
    // Each clause says what it disagrees with.
    const deposit = clause('Move-out deposit');
    const note = within(deposit).getByRole('note', { name: 'Conflict: Deposit return' });
    expect(note.textContent).toBe('Deposit return 14 days here 30 days Security depositIgnore');

    // Publishing stops at the list.
    const list = part('Conflicts');
    expect(within(list).queryByRole('button', { name: 'Publish anyway' })).toBeNull();
    await user.click(button('Publish'));
    expect(mocks.publish).not.toHaveBeenCalled();
    expect(list.contains(document.activeElement)).toBe(true);
    const subjects = () =>
      within(list)
        .getAllByRole('heading', { level: 3 })
        .map(({ textContent }) => textContent);
    expect(subjects()).toEqual(['Rent', 'Deposit return']);

    // A typed amount can become the lease's own field.
    await user.click(within(list).getByRole('button', { name: 'Use field' }));
    expect(wording('Paying rent').textContent).toBe('The monthly rent is Monthly rent.');
    await waitFor(() => expect(subjects()).toEqual(['Deposit return']));

    // One a manager has looked at can be set aside, and stays that way.
    await user.click(within(deposit).getByRole('button', { name: 'Ignore' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Conflicts' })).toBeNull());
    await waitFor(() => expect(status()).toBe('Saved'), { timeout: 3000 });
    expect(mocks.save.mock.calls.at(-1)![1].ignored).toHaveLength(1);

    mocks.publish.mockResolvedValueOnce({ template: template({ version: 4, revision: 9 }) });
    await user.click(button('Publish'));
    await waitFor(() => expect(mocks.publish).toHaveBeenCalledOnce());
  });

  it('can be published in spite of a conflict', async () => {
    const user = userEvent.setup();
    const { items } = content();
    show(
      template({
        hasDraft: true,
        content: content({
          items: [...items, written('extra', 'Paying', 'The monthly rent is $1,500.')],
        }),
      }),
    );
    mocks.publish.mockResolvedValueOnce({ template: template({ version: 4, revision: 8 }) });
    await user.click(button('Publish'));
    await user.click(button('Publish anyway'));
    await waitFor(() => expect(mocks.publish).toHaveBeenCalledWith('t1', 7));
  });

  it('offers the clause for a fee the lease never mentions', async () => {
    const user = userEvent.setup();
    show(
      template({
        hasDraft: true,
        content: content({ defaultFees: { ...content().defaultFees, lateFee: '75' } }),
      }),
    );
    const list = part('Conflicts');
    expect(within(list).getByRole('heading', { level: 3 }).textContent).toBe('Late fee');
    await user.click(within(list).getByRole('button', { name: 'Add clause' }));
    expect(wording('Late fee').textContent).toContain('one late fee of $75.00');
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Conflicts' })).toBeNull());
  });

  it('previews the lease a tenant would read', async () => {
    const user = userEvent.setup();
    const { container } = show();
    await user.click(button('Preview'));
    expect(container.textContent).toContain(
      'Rent is $1,775.00 per month, due in advance on the 1st day of each month.',
    );
    expect(document.activeElement).toBe(button('Edit'));
    expect(screen.queryByRole('heading', { name: 'Pets' })).toBeNull();
    await user.click(screen.getByRole('radio', { name: 'Pets allowed' }));
    expect(screen.getByRole('heading', { name: 'Pets' })).toBeTruthy();
    expect(screen.queryByRole('textbox', { name: /wording$/ })).toBeNull();
    // Undo has nothing to undo while nothing can be written.
    expect(button('Undo').disabled).toBe(true);
    await user.click(button('Edit'));
    expect(wording('Pets')).toBeTruthy();
  });

  it('restores an earlier version as an edit, under the current name', async () => {
    const user = userEvent.setup();
    const old = content({ name: 'Old name', items: content().items.slice(0, 1) });
    mocks.versions.mockResolvedValue({
      versions: [
        {
          version: 3,
          name: 'Texas lease',
          publishedAt: '2026-12-01T10:00:00.000Z',
          publishedBy: 'Jordan Mills',
        },
        {
          version: 2,
          name: 'Old name',
          publishedAt: '2026-11-01T10:00:00.000Z',
          publishedBy: null,
        },
      ],
    });
    mocks.version.mockImplementation(async (_id, version) => ({
      content: version === 2 ? old : content(),
    }));
    show();
    await menu(user, 'Versions');
    const restore = button('Restore');
    const [newest, before] = await waitFor(() => {
      const all = within(part('Versions')).getAllByRole('button');
      expect(all).toHaveLength(2);
      return all;
    });
    expect(newest.textContent).toMatch(/^Version 3Dec 1, 2026, .+ · Jordan MillsCurrent$/);
    // The same as what is written now.
    expect(restore.disabled).toBe(true);
    await user.click(before);
    await waitFor(() => expect(restore.disabled).toBe(false));
    await user.click(restore);
    expect(titles()).toEqual(['Rent']);
    expect(field('Name').value).toBe('Texas lease');
    await user.click(button('Undo'));
    expect(titles()).toHaveLength(4);
  });

  it('offers to modernise Lessor and Lessee wording', async () => {
    const user = userEvent.setup();
    const old = content();
    old.items[0] = { ...old.items[0], body: 'Lessee pays Lessor.' };
    show(template({ content: old, hasDraft: true }));
    await user.click(button('Use Landlord and Tenant'));
    expect(wording('Rent').textContent).toBe('Tenant pays Landlord.');
    expect(screen.queryByRole('button', { name: 'Use Landlord and Tenant' })).toBeNull();
  });

  it('undoes and redoes from the keyboard, and saves at once', async () => {
    const user = userEvent.setup();
    show();
    await user.type(titleOf('Rent'), 's');
    await user.keyboard('{Control>}z{/Control}');
    expect(titles()[0]).toBe('Rent');
    await user.keyboard('{Control>}{Shift>}z{/Shift}{/Control}');
    expect(titles()[0]).toBe('Rents');
    await user.keyboard('{Control>}s{/Control}');
    expect(mocks.save).toHaveBeenCalledOnce();
    // In a search field they belong to what is typed there.
    await user.click(screen.getByRole('searchbox', { name: 'Search clauses', hidden: true }));
    await user.keyboard('{Control>}z{/Control}');
    expect(titles()[0]).toBe('Rents');
  });

  it('saves before it leaves, and comes back to the template', async () => {
    const user = userEvent.setup();
    show();
    await user.type(field('Name'), '!');
    await user.click(screen.getByRole('link', { name: 'Close' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith('/leases/templates?template=t1'));
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  it('asks before leaving when saving is not possible', async () => {
    const user = userEvent.setup();
    mocks.save.mockResolvedValue({ error: 'Your changes could not be saved.' });
    show();
    await user.type(field('Name'), '!');
    await user.click(screen.getByRole('link', { name: 'Close' }));
    await screen.findByRole('dialog', { name: 'Leave without saving?' });
    expect(assign).not.toHaveBeenCalled();
    await user.click(button('Leave'));
    expect(assign).toHaveBeenCalledWith('/leases/templates?template=t1');
  });
});

describe('beside the lease', () => {
  const living = [
    'rent',
    'late-fee',
    'subletting',
    'pets',
    'no-pets',
    'parking',
    'smoke-free',
    'insurance',
    'utilities-tenant',
    'utilities-landlord',
    'quiet-hours',
  ];
  /** Enough of the lease to have something to switch. */
  const whole = () =>
    template({
      content: content(
        { defaultFees: { ...content().defaultFees, lateFee: '75', graceDays: 5 } },
        living,
      ),
    });
  const saved = async () => {
    await waitFor(() => expect(status()).toBe('Saved'), { timeout: 3000 });
    return mocks.save.mock.calls.at(-1)![1];
  };

  it('says what every lease starts with, and the wording follows', async () => {
    const user = userEvent.setup();
    show(whole());
    expect(field('Late after').value).toBe('5 days');
    expect(field('Late fee').value).toBe('$75');
    await user.selectOptions(field('Due on the'), '5th');
    await user.clear(field('Late after'));
    await user.type(field('Late after'), '3');
    await user.clear(field('Late fee'));
    await user.type(field('Late fee'), '60');
    // The value being set is marked in the wording.
    const marked = () =>
      [...document.querySelectorAll('[data-field][data-at]')].map((chip) => chip.textContent);
    expect(marked()).toEqual(['$60.00']);
    expect(wording('Rent').textContent).toContain('on the 5th day of each month');
    expect(wording('Late fee').textContent).toContain('within 3 days after it is due');
    expect(wording('Late fee').textContent).toContain('one late fee of $60.00');
    expect((await saved()).defaultFees).toMatchObject({
      rentDueDay: 5,
      graceDays: 3,
      lateFee: '60',
    });
    // Without one, the clause that charges it is for no lease.
    await user.clear(field('Late fee'));
    expect(wording('Late fee').textContent).toContain('one late fee of Late fee');
  });

  it('sets a usual term from the wording too', async () => {
    const user = userEvent.setup();
    show(whole());
    await user.click(within(wording('Rent')).getByText('1st'));
    const due = screen.getByRole('dialog', { name: 'Rent due day' });
    const day = within(due).getByRole<HTMLSelectElement>('combobox', { name: 'Due on the' });
    expect(document.activeElement).toBe(day);
    await user.selectOptions(day, '15th');
    expect(wording('Rent').textContent).toContain('on the 15th day');
    expect(field('Due on the').value).toBe('15');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog', { name: 'Rent due day' })).toBeNull();

    // What each lease has of its own has no value here.
    await user.click(within(wording('Rent')).getByText('Monthly rent'));
    const rent = screen.getByRole('dialog', { name: 'Monthly rent' });
    expect(within(rent).queryByRole('textbox')).toBeNull();
    await user.click(within(rent).getByRole('button', { name: 'Remove' }));
    expect(wording('Rent').textContent).not.toContain('Monthly rent');
  });

  it('allows what a clause forbids by taking the clause out, and puts it back as it was', async () => {
    const user = userEvent.setup();
    show(whole());
    const order = titles();
    const smoking = screen.getByRole('switch', { name: 'Smoking' });
    expect(smoking.getAttribute('aria-checked')).toBe('false');
    await user.type(titleOf('Smoking and vaping'), ' rules');
    await user.click(smoking);
    expect(smoking.getAttribute('aria-checked')).toBe('true');
    expect(titles()).toEqual(order.filter((title) => title !== 'Smoking and vaping'));
    await user.click(smoking);
    // With the landlord's own words, where it stood.
    expect(titles()).toEqual(
      order.map((title) => (title === 'Smoking and vaping' ? `${title} rules` : title)),
    );
  });

  it('has no switch for what another clause already settles', async () => {
    const user = userEvent.setup();
    show(whole());
    expect(screen.getByRole('switch', { name: 'Subletting' })).toBeTruthy();
    await user.click(button('Your own'));
    await user.type(titleOf('Clause 11'), 'Roommates{Enter}');
    fireEvent.input(wording('Roommates'), {
      target: { textContent: 'Tenant may sublet the Premises.' },
    });
    await waitFor(() => expect(screen.queryByRole('switch', { name: 'Subletting' })).toBeNull());
    expect(screen.getByRole('switch', { name: 'Smoking' })).toBeTruthy();
  });

  it('starts leases with pets allowed, and marks the clause for that', async () => {
    const user = userEvent.setup();
    show(whole());
    const pets = screen.getByRole('switch', { name: 'Pets' });
    expect(pets.getAttribute('aria-checked')).toBe('false');
    await user.click(pets);
    expect(clause('Pets').hasAttribute('data-on')).toBe(true);
    expect(clause('No pets').hasAttribute('data-on')).toBe(false);
    expect((await saved()).defaultFees.petsAllowed).toBe(true);
    await user.click(pets);
    expect(clause('No pets').hasAttribute('data-on')).toBe(true);
    // As it was published, so there is nothing kept about pets.
    expect((await saved()).defaultFees).not.toHaveProperty('petsAllowed', true);
  });

  it('adds and drops the usual clauses in their place', async () => {
    const user = userEvent.setup();
    show(whole());
    const order = titles();
    const pressed = (name: string) => button(name).getAttribute('aria-pressed');
    for (const name of ['Parking', 'Utilities', 'Quiet hours', 'Insurance'])
      expect(pressed(name)).toBe('true');
    await user.click(button('Utilities'));
    expect(pressed('Utilities')).toBe('false');
    expect(titles()).toHaveLength(order.length - 2);
    await user.click(button('Utilities'));
    expect(titles()).toEqual(order);

    // One it never had goes where the general lease has it.
    cleanup();
    show(template({ content: content({}, ['rent', 'subletting', 'smoke-free']) }));
    await user.click(button('Parking'));
    expect(titles()).toEqual(['Rent', 'Subletting', 'Parking', 'Smoking and vaping']);
  });

  it('offers every ready-made clause under More', async () => {
    const user = userEvent.setup();
    show(whole());
    await user.click(button('More'));
    await user.type(
      screen.getByRole('combobox', { name: 'Search or name a new one' }),
      'lead-based{Enter}',
    );
    expect(titles().at(-1)).toBe('Lead-based paint');
  });

  it('changes local values with the state and cites where they come from', async () => {
    const user = userEvent.setup();
    show();
    const period = field('Deposit returned within');
    expect(period.value).toBe('30 days');
    expect(
      screen.getAllByRole('link', { name: /Tex\. Prop\. Code/, hidden: true }).length,
    ).toBeGreaterThan(0);
    await user.clear(period);
    await user.type(period, '10 days');
    expect(wording('Security deposit').textContent).toContain('within 10 days after');
    await user.click(screen.getByRole('button', { name: 'Use', hidden: true }));
    expect(period.value).toBe('30 days');
    await user.selectOptions(field('State'), '');
    expect(wording('Security deposit').textContent).toContain(
      'within the time the law requires after',
    );
    await user.selectOptions(field('State'), 'California');
    expect(screen.getByText('California rules applied')).toBeTruthy();
    expect(screen.getByText(/^California rules checked/)).toBeTruthy();
    expect(wording('Security deposit').textContent).toContain('within 21 days after');
  });

  it('finds a clause and goes to it', async () => {
    const user = userEvent.setup();
    show(whole());
    const contents = within(screen.getByRole('navigation', { name: 'Contents', hidden: true }));
    const names = () =>
      contents.getAllByRole('listitem', { hidden: true }).map((row) => row.textContent);
    const parking = titles().indexOf('Parking') + 1;
    expect(names()).toHaveLength(titles().length);
    await user.type(contents.getByRole('searchbox', { hidden: true }), 'parking');
    expect(names()).toEqual([`${parking}Parking`]);
    await user.click(contents.getByRole('button', { name: /Parking/, hidden: true }));
    await waitFor(() => expect(clause('Parking').hasAttribute('data-active')).toBe(true));
    await user.clear(contents.getByRole('searchbox', { hidden: true }));
    await user.type(contents.getByRole('searchbox', { hidden: true }), 'zebra');
    expect(contents.getByText('Nothing found')).toBeTruthy();
  });

  it('moves a clause from the list, and adds one to a section', async () => {
    const user = userEvent.setup();
    show();
    const contents = within(screen.getByRole('navigation', { name: 'Contents', hidden: true }));
    const row = contents.getByRole('button', { name: /Security deposit/, hidden: true });
    row.focus();
    fireEvent.keyDown(row, { key: 'ArrowUp', altKey: true });
    expect(titles()).toEqual(['Security deposit', 'Rent', 'Pets', 'Quiet hours']);
    await waitFor(() => expect(document.activeElement).toBe(row));

    const rows = contents.getAllByRole('listitem', { hidden: true });
    const transfer = { effectAllowed: '', setData: vi.fn() };
    vi.spyOn(rows[2], 'getBoundingClientRect').mockReturnValue({ top: 0, height: 36 } as DOMRect);
    /** Over the lower half of a row. */
    const over = (row: HTMLElement) => {
      const event = createEvent.dragOver(row, { dataTransfer: transfer });
      Object.defineProperty(event, 'clientY', { value: 30 });
      fireEvent(row, event);
    };
    fireEvent.dragStart(rows[0], { dataTransfer: transfer });
    // Another section does not take it.
    over(rows[3]);
    expect(rows[3].dataset.drop).toBeUndefined();
    over(rows[2]);
    expect(rows[2].dataset.drop).toBe('after');
    fireEvent.drop(rows[2], { dataTransfer: transfer });
    expect(titles()).toEqual(['Rent', 'Pets', 'Security deposit', 'Quiet hours']);

    await user.click(contents.getByRole('button', { name: 'Add to house rules', hidden: true }));
    await user.type(
      screen.getByRole('combobox', { name: 'Search or name a new one' }),
      'Bicycles{Enter}',
    );
    expect(titles().at(-1)).toBe('Bicycles');
  });

  it('sets which properties use it, and puts the choice back if that fails', async () => {
    const user = userEvent.setup();
    show();
    const used = screen.getByText('Properties').closest('details')!;
    expect(used.querySelector('summary')!.textContent).toBe('PropertiesOak Row');
    const box = (name: RegExp) =>
      within(used).getByRole<HTMLInputElement>('checkbox', { name, hidden: true });
    mocks.load.mockResolvedValueOnce({
      properties: homes.map((one) => ({ ...one, template: { id: 't1', name: 'Texas lease' } })),
    });
    await user.click(box(/Elm Court/));
    expect(mocks.choose).toHaveBeenCalledWith({ p2: 't1' });
    expect(box(/Elm Court/).checked).toBe(true);
    await waitFor(() => expect(used.querySelector('summary')!.textContent).toBe('PropertiesAll 3'));

    cleanup();
    show();
    mocks.choose.mockResolvedValueOnce({ error: 'Property not found.' });
    await user.click(
      screen.getByRole<HTMLInputElement>('checkbox', { name: /Bay House/, hidden: true }),
    );
    await screen.findByText('Property not found.');
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLInputElement>('checkbox', { name: /Bay House/, hidden: true }).checked,
      ).toBe(false),
    );
  });

  it('gives properties to a template once it is published', () => {
    show(template({ version: 0, hasDraft: true }));
    const used = screen.getByText('Properties').closest('details')!;
    expect(within(used).getByText('Publish it first')).toBeTruthy();
    expect(within(used).queryByRole('checkbox', { hidden: true })).toBeNull();
  });
});
