// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ save: vi.fn(), choose: vi.fn(), refresh: vi.fn() }));
vi.mock('@/app/(manager)/owners/actions', () => ({
  saveOwnerAction: mocks.save,
  chooseOwnerAction: mocks.choose,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import { ChooseOwner } from '@/components/owners/ChooseOwner';
import { browserParts } from '../lease-builder/fixture';
import { pressButton } from '../press';

const person = (name: string) => ({
  id: name.toLowerCase(),
  name,
  email: `${name.toLowerCase()}@example.test`,
});
const chosen = (name: string) => ({
  owner: { name, email: person(name).email, role: 'OWNER', you: false },
  company: 'Harbor Homes',
});
const show = (names: string[], onChosen?: () => void) =>
  render(
    <ChooseOwner
      property={{ id: 'maple', name: 'Maple Court' }}
      owners={names.map(person)}
      onChosen={onChosen}
    />,
  );
const press = (name: string | RegExp) => pressButton(name);

beforeEach(() => {
  browserParts();
  vi.resetAllMocks();
});
afterEach(cleanup);

describe('choosing who owns a property', () => {
  it('takes one press on somebody known', async () => {
    mocks.choose.mockResolvedValue(chosen('Olive'));
    show(['Amir', 'Olive']);
    await press('Choose an owner');
    const dialog = screen.getByRole('dialog', { name: 'Choose an owner' });
    expect(dialog.textContent).toContain('Maple Court');
    expect(within(dialog).queryByRole('searchbox')).toBeNull();
    await press(/^Olive/);
    expect(mocks.choose).toHaveBeenCalledWith('maple', 'olive');
    await waitFor(() => expect(mocks.refresh).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('hands the choice to whoever asked, instead of loading the page again', async () => {
    const onChosen = vi.fn();
    mocks.choose.mockResolvedValue(chosen('Olive'));
    show(['Olive'], onChosen);
    await press('Choose an owner');
    await press(/^Olive/);
    await waitFor(() => expect(onChosen).toHaveBeenCalledWith(chosen('Olive')));
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('adds somebody new and takes them straight away', async () => {
    mocks.save.mockResolvedValue({ owner: person('Zoe') });
    mocks.choose.mockResolvedValue(chosen('Zoe'));
    show([]);
    await press('Choose an owner');
    expect(screen.queryByRole('list')).toBeNull();
    await press('New owner');
    // One question at a time.
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Zoe');
    await userEvent.type(screen.getByRole('textbox', { name: 'Email' }), person('Zoe').email);
    await press('Add owner');
    await waitFor(() => expect(mocks.choose).toHaveBeenCalledWith('maple', 'zoe'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('adds somebody outside the form it is opened from, which is not sent with it', async () => {
    mocks.save.mockResolvedValue({ owner: person('Zoe') });
    mocks.choose.mockResolvedValue(chosen('Zoe'));
    const submit = vi.fn((event: React.FormEvent) => event.preventDefault());
    render(
      <form onSubmit={submit}>
        <ChooseOwner property={{ id: 'maple', name: 'Maple Court' }} owners={[]} />
      </form>,
    );
    await press('Choose an owner');
    await press('New owner');
    // A browser keeps the answer of a form inside another from the page, and loads a new one.
    const form = screen.getByRole('dialog').querySelector('form')!;
    expect(form.parentElement!.closest('form')).toBeNull();
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Zoe');
    await userEvent.type(screen.getByRole('textbox', { name: 'Email' }), person('Zoe').email);
    await press('Add owner');
    await waitFor(() => expect(mocks.choose).toHaveBeenCalledWith('maple', 'zoe'));
    expect(submit).not.toHaveBeenCalled();
  });

  it('keeps somebody new at hand when choosing them did not work', async () => {
    mocks.save.mockResolvedValue({ owner: person('Zoe') });
    mocks.choose.mockResolvedValueOnce({ message: 'Property not found' });
    show(['Amir']);
    await press('Choose an owner');
    await press('New owner');
    await press('Cancel');
    expect(screen.getByRole('dialog', { name: 'Choose an owner' })).toBeTruthy();
    await press('New owner');
    await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Zoe');
    await userEvent.type(screen.getByRole('textbox', { name: 'Email' }), person('Zoe').email);
    await press('Add owner');
    expect((await screen.findByRole('alert')).textContent).toBe('Property not found');
    const names = within(screen.getByRole('list', { name: 'Owners' })).getAllByRole('button');
    expect(names.map((button) => button.textContent)).toEqual([
      'ZZoezoe@example.test',
      'AAmiramir@example.test',
    ]);
    mocks.choose.mockRejectedValueOnce(new Error('offline'));
    await press(/Zoe/);
    expect(await screen.findByText('The owner could not be saved. Try again.')).toBeTruthy();
    expect(mocks.save).toHaveBeenCalledOnce();
  });

  it('searches when there are many', async () => {
    show(['Amir', 'Ben', 'Cora', 'Dana', 'Eli', 'Fay', 'Gus', 'Hana', 'Ida']);
    await press('Choose an owner');
    const search = screen.getByRole('searchbox', { name: 'Search owners' });
    await userEvent.type(search, 'gus@');
    const list = screen.getByRole('list', { name: 'Owners' });
    expect(within(list).getAllByRole('button')).toHaveLength(1);
    await userEvent.type(search, 'x');
    expect(screen.getByText('No matches.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New owner' })).toBeTruthy();
  });
});
