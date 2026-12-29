// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  remove: vi.fn(),
  invite: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('@/app/(manager)/team/actions', () => ({
  saveMemberAction: mocks.save,
  removeMemberAction: mocks.remove,
  inviteMemberAction: mocks.invite,
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: mocks.refresh, replace: mocks.replace }),
}));

import { TeamList } from '@/components/team/TeamList';
import { ToastProvider } from '@/components/ui';
import type { TeamRow } from '@/lib/team/service';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const mail = { state: 'sent', at: '2026-12-22T12:00:00.000Z', id: 'mail-1' } as const;
const active = { state: 'active', mail: null, expired: false } as const;
const member = (name: string, over: Partial<TeamRow> = {}): TeamRow => ({
  id: name.toLowerCase(),
  name,
  email: `${name.toLowerCase()}@example.test`,
  phone: null,
  access: ['REPAIRS'],
  login: active,
  you: false,
  fixed: false,
  owns: [],
  ...over,
});
const show = (
  team: TeamRow[],
  { mode = 'live', adding = false }: Partial<Parameters<typeof TeamList>[0]> = {},
) =>
  render(
    <ToastProvider>
      <TeamList team={team} mode={mode} adding={adding} />
    </ToastProvider>,
  );
const row = (name: string) => within(screen.getByRole('row', { name: new RegExp(`^\\W*${name}`) }));
const access = (name: string) =>
  within(screen.getByRole('list', { name: `Access of ${name}` }))
    .getAllByRole('listitem')
    .map((one) => one.textContent);
const field = (name: string | RegExp) => screen.getByRole('textbox', { name });
const box = (name: RegExp) => screen.getByRole('checkbox', { name });
const press = (name: string | RegExp) => pressButton(name);
/** What was handed over to be saved, last. */
const sent = () => {
  const [id, form] = mocks.save.mock.calls.at(-1)! as [string | null, FormData];
  return { id, access: form.get('access'), areas: form.getAll('area'), email: form.get('email') };
};

beforeEach(() => {
  browserParts();
  vi.resetAllMocks();
});
afterEach(cleanup);

describe('the team', () => {
  it('shows what everybody may do, and how far their login is', () => {
    show([
      member('Jordan', { access: 'ALL', you: true, fixed: true }),
      member('Sam', { access: 'ALL', phone: '(512) 555-0100' }),
      member('Robin', { access: ['LEASING', 'MONEY'] }),
      member('Casey', { login: { state: 'invited', mail, expired: false } }),
      member('Dana', { login: { state: 'none', mail: null, expired: false } }),
    ]);
    expect(access('Jordan')).toEqual(['Everything']);
    expect(access('Robin')).toEqual(['Leasing', 'Money']);
    expect(access('Casey')).toEqual(['Repairs']);
    expect(row('Sam').getByRole('link').getAttribute('href')).toBe('tel:5125550100');

    // Nobody changes what they may do themselves. Who they are, they do.
    expect(row('Jordan').getByText('Jordan (you)')).toBeTruthy();
    expect(row('Jordan').queryByRole('button')).toBeNull();
    const edit = row('Jordan').getByRole('link', { name: 'Edit Jordan' });
    expect([edit.textContent, edit.getAttribute('href')]).toEqual(['Edit', '#your-details']);
    const buttons = (name: string) =>
      row(name)
        .getAllByRole('button')
        .map((button) => button.getAttribute('aria-label'));
    expect(buttons('Sam')).toEqual(['Edit Sam']);
    expect(buttons('Casey')).toEqual(['Send again to Casey', 'Edit Casey']);
    expect(buttons('Dana')).toEqual(['Send invite to Dana', 'Edit Dana']);
  });

  it('sends a link again, and says when it can’t', async () => {
    const team = [member('Casey', { login: { state: 'invited', mail, expired: true } })];
    mocks.invite.mockResolvedValueOnce({ mail });
    show(team);
    expect(row('Casey').getByText('Invite expired')).toBeTruthy();
    await press('Send again to Casey');
    expect(mocks.invite).toHaveBeenCalledExactlyOnceWith('casey');
    expect(await screen.findByText('Invite sent')).toBeTruthy();
    cleanup();

    show(team, { mode: 'off' });
    expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
    expect(screen.getByRole('link', { name: 'Set up email' }).getAttribute('href')).toBe(
      '/integrations#payment-reminders',
    );
  });
});

describe('somebody new on the team', () => {
  it('gets something to do before they are saved, and the link to get in', async () => {
    show([member('Jordan', { access: 'ALL', you: true, fixed: true })], { adding: true });
    const dialog = screen.getByRole('dialog', { name: 'Add person' });
    expect(within(dialog).queryByRole('button', { name: 'Remove' })).toBeNull();
    // The least comes first: what they work on is chosen, not taken away.
    expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Only some' }).checked).toBe(true);
    await userEvent.type(field('Name'), 'Casey');
    await userEvent.type(field('Email'), 'casey@example.test');

    mocks.save.mockResolvedValueOnce({ problems: { access: 'Choose at least one.' } });
    await press('Add person');
    expect(await within(dialog).findByText('Choose at least one.')).toBeTruthy();
    const areas = screen.getByRole('group', { name: 'Access' });
    await waitFor(() => expect(document.activeElement).toBe(areas));
    expect(field('Name')).toHaveProperty('value', 'Casey');

    mocks.save.mockResolvedValueOnce({ saved: true, name: 'Casey', invite: { mail } });
    await userEvent.click(box(/^Repairs/));
    await userEvent.click(box(/^Money/));
    await press('Add person');
    expect(await screen.findByText('Casey was invited')).toBeTruthy();
    expect(sent()).toEqual({
      id: null,
      access: 'SOME',
      areas: ['REPAIRS', 'MONEY'],
      email: 'casey@example.test',
    });
    expect(mocks.refresh).toHaveBeenCalled();
  });

  it('can have everything, and then there is nothing to choose', async () => {
    show([], { adding: true });
    await userEvent.click(screen.getByRole('radio', { name: 'Everything' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByText('Settings, owners and this team too.')).toBeTruthy();
    await userEvent.type(field('Name'), 'Sam');
    await userEvent.type(field('Email'), 'sam@example.test');
    mocks.save.mockResolvedValueOnce({
      saved: true,
      name: 'Sam',
      invite: { mail: { ...mail, state: 'failed', problem: 'unreachable' } },
    });
    await press('Add person');
    expect((await screen.findByText(/^Sam was saved\./)).textContent).not.toBe('Sam was saved. ');
    expect(sent()).toMatchObject({ access: 'ALL', areas: [] });
  });
});

describe('somebody who is on the team', () => {
  it('is opened with what they may do now', async () => {
    show([member('Robin', { access: ['LEASING', 'MONEY'], phone: '(512) 555-0100' })]);
    await press('Edit Robin');
    const checked = () =>
      screen
        .getAllByRole<HTMLInputElement>('checkbox')
        .filter((one) => one.checked)
        .map((one) => one.value);
    expect(checked()).toEqual(['LEASING', 'MONEY']);
    expect(field(/^Phone/)).toHaveProperty('value', '(512) 555-0100');
    mocks.save.mockResolvedValueOnce({ saved: true, name: 'Robin' });
    await userEvent.click(box(/^Money/));
    await press('Save');
    expect(await screen.findByText('Person saved')).toBeTruthy();
    expect(sent()).toMatchObject({ id: 'robin', access: 'SOME', areas: ['LEASING'] });
  });

  it('is told about a new email before it is saved', async () => {
    show([member('Robin'), member('Casey', { login: { state: 'invited', mail, expired: false } })]);
    await press('Edit Robin');
    const note = /stops working\. Robin chooses a new password\./;
    expect(screen.queryByText(note)).toBeNull();
    await userEvent.type(field('Email'), '.new');
    expect(screen.getByText(note).textContent).toContain('robin@example.test');
    // As it was, however it is spelled.
    await userEvent.clear(field('Email'));
    await userEvent.type(field('Email'), 'ROBIN@example.test');
    expect(screen.queryByText(note)).toBeNull();
    cleanup();

    // Somebody who has never been in loses nothing.
    show([member('Casey', { login: { state: 'invited', mail, expired: false } })]);
    await press('Edit Casey');
    await userEvent.type(field('Email'), '.new');
    expect(screen.queryByText(/stops working/)).toBeNull();
  });

  it.each([
    [{}, 'robin@example.test stops working.'],
    [{ owns: ['Maple Court', 'Cedar Row'] }, 'They stay the owner of Maple Court and Cedar Row.'],
  ])('leaves it with what that means: %j', async (over, words) => {
    show([member('Robin', over)]);
    await press('Edit Robin');
    await press('Remove');
    expect(await screen.findByText(words)).toBeTruthy();
    expect(mocks.remove).not.toHaveBeenCalled();
    const [asked] = screen
      .getAllByRole('dialog')
      .filter((dialog) => dialog.textContent!.includes(words));
    await pressButton(/^Remove/, asked);
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith('robin');
    expect(await screen.findByText('Person removed')).toBeTruthy();
  });
});
