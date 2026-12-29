// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ...{ load: vi.fn(), refresh: vi.fn(), homes: vi.fn(), save: vi.fn(), withdraw: vi.fn() },
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));
vi.mock('@/components/shell/go', async (original) => ({
  ...(await original<typeof import('@/components/shell/go')>()),
  load: mocks.load,
}));
vi.mock('@/app/(manager)/leasing/actions', () => ({
  homesToLetAction: mocks.homes,
  saveInvitationAction: mocks.save,
  withdrawInvitationAction: mocks.withdraw,
}));

import { InvitationMenu, type InvitationEntry } from '@/components/applications/InvitationMenu';
import { ToastProvider } from '@/components/ui';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const homes = [
  {
    ...{ id: 'maple', name: 'Maple Court' },
    homes: [
      { id: 'm1', name: 'Maple Court 1A' },
      { id: 'm2', name: 'Maple Court 1B' },
    ],
  },
];
const iris: InvitationEntry = {
  ...{ id: 'invitation', name: 'Iris Novak', email: 'iris@example.test' },
  ...{ home: { id: 'm1', name: 'Maple Court 1A' }, begun: false, works: true },
};

beforeEach(() => {
  browserParts();
  mocks.homes.mockResolvedValue(homes);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

const open = async (entry: string, over: Partial<InvitationEntry> = {}) => {
  render(
    <ToastProvider>
      <InvitationMenu
        entry={{ ...iris, ...over }}
        scope={{ propertyId: 'maple', unitId: 'm1' }}
        className="menu"
      />
    </ToastProvider>,
  );
  await userEvent.click(screen.getByRole('button', { name: 'More about Iris Novak' }));
  await userEvent.click(screen.getByRole('button', { name: entry }));
};
const dialog = () => screen.getByRole<HTMLDialogElement>('dialog');
const field = <E extends HTMLElement = HTMLInputElement>(name: string) =>
  within(dialog()).getByLabelText<E>(name);
const home = () => field<HTMLSelectElement>('Home');
const DELETED = 'What they have filled in is deleted.';

describe('an invitation is put right', () => {
  it('begins with what it says now', async () => {
    const coming = Promise.withResolvers<typeof homes>();
    mocks.homes.mockReturnValueOnce(coming.promise);
    await open('Edit invitation');
    expect(dialog().querySelector('h2')!.textContent).toBe('Edit invitation');
    expect([field('Full name').value, field('Email').value, home().value]).toEqual([
      ...['Iris Novak', 'iris@example.test', 'm1'],
    ]);
    // Its own home is there before the others are.
    expect([...home().options].map(({ textContent }) => textContent)).toEqual(['Maple Court 1A']);
    expect(document.activeElement).toBe(field('Full name'));
    expect(mocks.homes).toHaveBeenCalledExactlyOnceWith('m1');
    coming.resolve(homes);
    await waitFor(() => expect(home().options).toHaveLength(2));
    expect(home().value).toBe('m1');
    expect(home().querySelector('optgroup')!.label).toBe('Maple Court');
  });

  it.each([
    [false, 'Invitation saved'],
    [true, 'Saved. Send them the new link.'],
  ])('says whether there is a new link to send: %s', async (renewed, words) => {
    await open('Edit invitation');
    await waitFor(() => expect(home().options).toHaveLength(2));
    await userEvent.clear(field('Email'));
    await userEvent.type(field('Email'), 'novak@example.test');
    await userEvent.selectOptions(home(), 'Maple Court 1B');
    mocks.save.mockResolvedValue({ saved: true, renewed });
    await pressButton('Save', dialog());
    expect((await screen.findByText(words)).closest('.toast')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    const [id, data] = mocks.save.mock.lastCall!;
    expect([id, Object.fromEntries(data)]).toEqual([
      'invitation',
      { name: 'Iris Novak', email: 'novak@example.test', home: 'm2' },
    ]);
    // The page they stay on shows what is new.
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.load).not.toHaveBeenCalled();
  });

  it('warns of what another address does to what is filled in, and only then', async () => {
    await open('Edit invitation', { begun: true });
    const said = () => dialog().textContent!.includes(DELETED);
    expect(said()).toBe(false);
    await userEvent.type(field('Email'), 'x');
    expect(said()).toBe(true);
    await userEvent.type(field('Email'), '{Backspace}');
    expect(said()).toBe(false);
    // In capitals it is the same one.
    await userEvent.clear(field('Email'));
    await userEvent.type(field('Email'), ' IRIS@example.test ');
    expect(said()).toBe(false);
    cleanup();
    await open('Edit invitation');
    await userEvent.type(field('Email'), 'x');
    expect(said()).toBe(false);
  });

  it('shows what is wrong where it is wrong, and keeps what was typed', async () => {
    mocks.homes.mockRejectedValueOnce(new Error('offline'));
    await open('Edit invitation');
    expect(
      await within(dialog()).findByText('The homes could not be loaded. Try again.'),
    ).toBeTruthy();
    await userEvent.clear(field('Email'));
    await userEvent.type(field('Email'), 'beside@example.test');
    const clash = 'They have an invitation for this home already.';
    mocks.save.mockResolvedValueOnce({ problems: { email: clash } });
    await pressButton('Save', dialog());
    expect(await within(dialog()).findByText(clash)).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(field('Email')));
    expect(field('Email').value).toBe('beside@example.test');
    mocks.save.mockResolvedValueOnce({ problems: { home: 'Choose a home.' } });
    await pressButton('Save', dialog());
    expect(await within(dialog()).findByText('Choose a home.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(home()));
    const used = 'This application has already been submitted.';
    mocks.save.mockResolvedValueOnce({ problems: {}, message: used });
    await pressButton('Save', dialog());
    expect(await within(dialog()).findByText(used)).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('an invitation is taken back', () => {
  const STOPS = 'Their link stops working.';
  const DEAD = 'Their link doesn’t work any more.';

  it.each([
    [{ works: true, begun: false }, STOPS],
    [{ works: true, begun: true }, `${STOPS} ${DELETED}`],
    [{ works: false, begun: false }, DEAD],
    [{ works: false, begun: true }, `${DEAD} ${DELETED}`],
  ])('after saying what that does: %o', async (over, words) => {
    await open('Withdraw invitation', over);
    expect(dialog().querySelector('h2')!.textContent).toBe('Withdraw Iris Novak’s invitation?');
    expect(dialog().querySelector('.dialog-description')!.textContent).toBe(words);
    expect(mocks.withdraw).not.toHaveBeenCalled();
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.withdraw).not.toHaveBeenCalled();
  });

  it('and leads to the applications of its home', async () => {
    await open('Withdraw invitation');
    const used = 'This application has already been submitted.';
    mocks.withdraw.mockResolvedValueOnce({ problems: {}, message: used });
    await pressButton('Withdraw invitation', dialog());
    expect(await within(dialog()).findByText(used)).toBeTruthy();
    expect(mocks.load).not.toHaveBeenCalled();
    mocks.withdraw.mockResolvedValueOnce({ saved: true });
    await pressButton('Withdraw invitation', dialog());
    await waitFor(() =>
      expect(mocks.load).toHaveBeenCalledExactlyOnceWith(
        '/applications?propertyId=maple&unitId=m1&notice=uninvited',
      ),
    );
    expect(mocks.withdraw.mock.calls).toEqual([['invitation'], ['invitation']]);
  });

  it('and says when that didn’t work', async () => {
    await open('Withdraw invitation');
    mocks.withdraw.mockRejectedValueOnce(new Error('offline'));
    await pressButton('Withdraw invitation', dialog());
    expect(
      await within(dialog()).findByText('The invitation could not be withdrawn. Try again.'),
    ).toBeTruthy();
    expect(mocks.load).not.toHaveBeenCalled();
  });
});
