// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  remove: vi.fn(),
  invite: vi.fn(),
  turnOff: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('@/app/(manager)/owners/actions', () => ({
  saveOwnerAction: mocks.save,
  removeOwnerAction: mocks.remove,
  inviteOwnerAction: mocks.invite,
  turnOffOwnerLoginAction: mocks.turnOff,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }),
}));

import { OwnerList } from '@/app/(manager)/owners/OwnerList';
import { ToastProvider } from '@/components/ui';
import type { OwnerRow } from '@/lib/owners/service';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const mail = { state: 'kept', at: '2026-12-22T12:00:00.000Z', id: 'mail-1' } as const;
const owner = (name: string, over: Partial<OwnerRow> = {}): OwnerRow => ({
  id: name.toLowerCase(),
  name,
  email: `${name.toLowerCase()}@example.test`,
  phone: null,
  manager: false,
  properties: [],
  login: { state: 'none', mail: null, expired: false },
  signing: false,
  removable: true,
  ...over,
});
const home = (name: string) => ({ id: name.toLowerCase(), name, units: 1 });
const show = (
  owners: OwnerRow[],
  { mode = 'live', adding = false }: Partial<Parameters<typeof OwnerList>[0]> = {},
) =>
  render(
    <ToastProvider>
      <OwnerList owners={owners} mode={mode} adding={adding} viewerId="jordan" />
    </ToastProvider>,
  );
const row = (name: string) => screen.getByRole('row', { name: new RegExp(`^\\W*${name}`) });
const press = (name: string | RegExp) => pressButton(name);
const field = (name: string | RegExp) => screen.getByRole('textbox', { name });

beforeEach(() => {
  browserParts();
  vi.resetAllMocks();
});
afterEach(cleanup);

describe('the owners', () => {
  it('show how to reach them, what is theirs and how far their login is', () => {
    show([
      owner('Olive', {
        phone: '(512) 555-0100',
        properties: ['Ash', 'Birch', 'Cedar', 'Dogwood', 'Elm'].map(home),
        login: { state: 'invited', mail, expired: false },
      }),
      owner('Amir', { login: { state: 'active', mail: null, expired: false } }),
      owner('Jordan', { manager: true, login: { state: 'active', mail: null, expired: false } }),
    ]);
    const olive = within(row('Olive'));
    expect(olive.getByText('olive@example.test')).toBeTruthy();
    expect(olive.getByRole('link', { name: '(512) 555-0100' }).getAttribute('href')).toBe(
      'tel:5125550100',
    );
    const homes = olive.getByRole('list', { name: 'Properties of Olive' });
    expect(
      within(homes)
        .getAllByRole('link')
        .map((link) => [link.textContent, link.getAttribute('href')]),
    ).toEqual([
      ['Ash', '/properties/ash'],
      ['Birch', '/properties/birch'],
      ['Cedar', '/properties/cedar'],
    ]);
    expect(within(homes).getByText('+2 more').getAttribute('title')).toBe('Dogwood, Elm');
    expect(olive.getByText('Invited')).toBeTruthy();
    expect(olive.getByRole('link', { name: 'View email to Olive' }).getAttribute('href')).toBe(
      '/sandbox/mail/mail-1',
    );
    expect(olive.getByRole('button', { name: 'Send again to Olive' })).toBeTruthy();

    // Nothing more to send to somebody who signs in already.
    expect(within(row('Amir')).getByText('None')).toBeTruthy();
    expect(within(row('Amir')).getAllByRole('button')).toHaveLength(1);
    // A manager’s own account is not changed from here.
    expect(within(row('Jordan')).getByText('Manager')).toBeTruthy();
    expect(row('Jordan').textContent).toContain('Jordan (you)');
    expect(within(row('Jordan')).queryByRole('button')).toBeNull();
  });

  it('are invited from the list', async () => {
    mocks.invite.mockResolvedValueOnce({ mail: { ...mail, state: 'sent' } });
    show([owner('Olive')]);
    await press('Send invite to Olive');
    expect(mocks.invite).toHaveBeenCalledWith('olive');
    expect(await screen.findByText('Invite sent')).toBeTruthy();
    expect(mocks.refresh).toHaveBeenCalled();
    mocks.invite.mockResolvedValueOnce({ message: 'Just sent. Try again in a minute.' });
    await press('Send invite to Olive');
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Just sent. Try again in a minute.',
    );
    cleanup();
    show([owner('Olive')], { mode: 'off' });
    expect(screen.queryByRole('button', { name: /invite/i })).toBeNull();
    expect(screen.getByRole('link', { name: 'Set up email' }).getAttribute('href')).toBe(
      '/integrations#payment-reminders',
    );
  });

  it('start with adding one', async () => {
    show([]);
    expect(screen.getByRole('heading', { name: 'No owners yet' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Add owner' }).getAttribute('href')).toBe(
      '/owners?add=1',
    );
    cleanup();

    show([], { adding: true });
    const dialog = screen.getByRole('dialog', { name: 'New owner' });
    expect(within(dialog).queryByRole('button', { name: 'Remove' })).toBeNull();
    mocks.save.mockResolvedValueOnce({ problems: { email: 'Enter a valid email.' } });
    await userEvent.type(field('Name'), 'Olive');
    await userEvent.type(field('Email'), 'olive@example');
    await press('Add owner');
    expect(await within(dialog).findByText('Enter a valid email.')).toBeTruthy();
    // What was typed stays, and the caret is where the problem is.
    await waitFor(() => expect(document.activeElement).toBe(field('Email')));
    expect(field('Name')).toHaveProperty('value', 'Olive');
    expect(mocks.refresh).not.toHaveBeenCalled();

    mocks.save.mockResolvedValueOnce({ owner: { id: 'olive', name: 'Olive', email: 'x' } });
    await userEvent.type(field('Email'), '.test');
    await press('Add owner');
    expect(await screen.findByText('Owner added')).toBeTruthy();
    const [id, form] = mocks.save.mock.calls.at(-1)!;
    expect([id, form.get('name'), form.get('email'), form.get('phone')]).toEqual([
      null,
      'Olive',
      'olive@example.test',
      '',
    ]);
    // The list is shown again, without the form.
    expect(mocks.replace).toHaveBeenCalledWith('/owners', { scroll: false });
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it('say what a new email does to a login in use, and only then', async () => {
    const active = { state: 'active', mail: null, expired: false } as const;
    show([owner('Olive', { login: active, removable: false }), owner('Amir')]);
    const consequence = 'olive@example.test stops working. Olive chooses a new password.';
    await press('Edit Olive');
    expect(field('Email')).toHaveProperty('value', 'olive@example.test');
    expect(screen.queryByText(consequence)).toBeNull();
    // The same address in capitals is the same address.
    await userEvent.clear(field('Email'));
    await userEvent.type(field('Email'), 'OLIVE@example.test');
    expect(screen.queryByText(consequence)).toBeNull();
    await userEvent.type(field('Email'), 's');
    expect(screen.getByText(consequence)).toBeTruthy();
    // Somebody with property is not removed.
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    await press('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.save).not.toHaveBeenCalled();

    await press('Edit Amir');
    await userEvent.type(field('Email'), 's');
    expect(screen.queryByText(/stops working/)).toBeNull();
  });

  it('are removed after one more question', async () => {
    show([owner('Olive')]);
    await press('Edit Olive');
    await press('Remove');
    const question = screen.getByRole('dialog', { name: 'Remove Olive?' });
    expect(mocks.remove).not.toHaveBeenCalled();
    mocks.remove.mockResolvedValueOnce({ message: 'They own a property or were sent a lease.' });
    await userEvent.click(within(question).getByRole('button', { name: 'Remove' }));
    expect((await screen.findByRole('alert')).textContent).toContain('They own a property');
    mocks.remove.mockResolvedValueOnce({});
    await press('Remove');
    await userEvent.click(
      within(screen.getByRole('dialog', { name: 'Remove Olive?' })).getByRole('button', {
        name: 'Remove',
      }),
    );
    expect(await screen.findByText('Owner removed')).toBeTruthy();
    expect(mocks.remove).toHaveBeenCalledWith('olive');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe('and their login', () => {
    const active = { state: 'active', mail: null, expired: false } as const;
    const invited = { state: 'invited', mail, expired: false } as const;
    const dialog = (name: string) => within(screen.getByRole('dialog', { name }));

    it('is turned off after one more question', async () => {
      show([owner('Olive', { login: active, removable: false })]);
      await press('Edit Olive');
      expect(dialog('Edit owner').getByText('Active')).toBeTruthy();
      await press('Turn off login');
      const question = dialog('Turn off Olive’s login?');
      expect(question.getByText('Olive is signed out and can’t sign in any more.')).toBeTruthy();
      expect(mocks.turnOff).not.toHaveBeenCalled();
      await userEvent.click(question.getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByRole('dialog', { name: /^Turn off/ })).toBeNull();
      expect(screen.getByRole('dialog', { name: 'Edit owner' })).toBeTruthy();

      mocks.turnOff.mockResolvedValueOnce({ message: 'Owner not found.' });
      await press('Turn off login');
      const turnOff = () =>
        userEvent.click(
          dialog('Turn off Olive’s login?').getByRole('button', { name: 'Turn off' }),
        );
      await turnOff();
      expect((await screen.findByRole('alert')).textContent).toContain('Owner not found.');
      expect(mocks.refresh).not.toHaveBeenCalled();
      mocks.turnOff.mockResolvedValueOnce({});
      await turnOff();
      expect(await screen.findByText('Login turned off')).toBeTruthy();
      expect(mocks.turnOff.mock.calls).toEqual([['olive'], ['olive']]);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(mocks.refresh).toHaveBeenCalledOnce();
      // Nothing else about them was saved.
      expect(mocks.save).not.toHaveBeenCalled();
    });

    it('is an invite that can be withdrawn until they sign in', async () => {
      show([owner('Olive', { login: invited, signing: true })]);
      await press('Edit Olive');
      expect(dialog('Edit owner').getByText('Invited')).toBeTruthy();
      await press('Withdraw invite');
      const question = dialog('Withdraw Olive’s invite?');
      expect(
        question.getByText(
          'The link in the email stops working. The link to the lease they still have to sign stops working too.',
        ),
      ).toBeTruthy();
      mocks.turnOff.mockResolvedValueOnce({});
      await userEvent.click(question.getByRole('button', { name: 'Withdraw' }));
      expect(await screen.findByText('Invite withdrawn')).toBeTruthy();
      expect(mocks.turnOff).toHaveBeenCalledExactlyOnceWith('olive');
    });

    it('isn’t there to turn off for somebody new, or who was never invited', async () => {
      show([owner('Olive')]);
      await press('Edit Olive');
      expect(screen.queryByText('No login', { selector: 'dialog *' })).toBeNull();
      expect(screen.queryByRole('button', { name: /Turn off|Withdraw/ })).toBeNull();
      cleanup();
      show([], { adding: true });
      expect(screen.queryByRole('button', { name: /Turn off|Withdraw/ })).toBeNull();
    });
  });

  it('can be searched once there are many', async () => {
    show(['Amir', 'Ben'].map((name) => owner(name)));
    expect(screen.queryByRole('searchbox')).toBeNull();
    cleanup();
    const names = ['Amir', 'Ben', 'Cora', 'Dana', 'Eli', 'Fay', 'Gus', 'Hana', 'Ida'];
    show(names.map((name) => owner(name)));
    const search = screen.getByRole('searchbox', { name: 'Search owners' });
    await userEvent.type(search, 'EXAMPLE han');
    expect(
      screen
        .getAllByRole('row')
        .slice(1)
        .map((entry) => entry.textContent),
    ).toEqual([expect.stringContaining('Hana')]);
    await userEvent.type(search, 'x');
    expect(screen.getByRole('heading', { name: 'No matches' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Add owner' })).toBeNull();
  });

  it('are all there again when one is removed and the search goes with them', async () => {
    const names = ['Amir', 'Ben', 'Cora', 'Dana', 'Eli', 'Fay', 'Gus', 'Hana', 'Ida'];
    const list = (people: string[]) => (
      <ToastProvider>
        <OwnerList
          owners={people.map((name) => owner(name))}
          mode="live"
          adding={false}
          viewerId="jordan"
        />
      </ToastProvider>
    );
    const { rerender } = render(list(names));
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search owners' }), 'hana');
    expect(screen.getAllByRole('row')).toHaveLength(2);
    rerender(list(names.filter((name) => name !== 'Hana')));
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getAllByRole('row')).toHaveLength(9);
  });
});
