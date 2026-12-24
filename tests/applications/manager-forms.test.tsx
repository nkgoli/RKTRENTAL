// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ invite: vi.fn(), report: vi.fn(), scope: vi.fn() }));
vi.mock('@/app/(manager)/leasing/actions', () => ({
  inviteAction: mocks.invite,
  saveReportAction: mocks.report,
}));
vi.mock('@/lib/workspace/scope', () => ({ loadWorkspaceScope: mocks.scope }));

import { AddReport } from '@/components/applications/AddReport';
import { InvitePerson } from '@/components/applications/InvitePerson';
import { ScopeLine } from '@/components/workspace/ScopeLine';
import { pressButton } from '../press';

const assign = vi.fn();
beforeEach(() => {
  vi.resetAllMocks();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, assign },
  });
});
afterEach(cleanup);

const buildings = [
  {
    ...{ id: 'maple', name: 'Maple Court' },
    units: [
      { id: 'm1', number: '1A', isImplicit: false },
      { id: 'm2', number: '1B', isImplicit: false },
    ],
  },
  { id: 'elm', name: '18 Elm Street', units: [{ id: 'e1', number: '1', isImplicit: true }] },
];

describe('inviting somebody to any home', () => {
  const show = (over = {}) =>
    render(
      <InvitePerson
        {...{ buildings, requestKey: 'key', unavailable: '', back: '/applications', ...over }}
      />,
    );
  const select = (name: string) => screen.getByLabelText<HTMLSelectElement>(name);

  it('asks for a home first, and goes to the invitation once it is sent', async () => {
    show();
    await userEvent.type(screen.getByLabelText('Full name'), 'Sam Rivers');
    await userEvent.type(screen.getByLabelText('Email'), 'sam@example.com');
    await pressButton('Send invitation');
    expect(await screen.findByText('Choose a property first.')).toBeTruthy();
    await userEvent.selectOptions(select('Property'), 'Maple Court');
    await pressButton('Send invitation');
    expect(await screen.findByText('Choose a home.')).toBeTruthy();
    expect(mocks.invite).not.toHaveBeenCalled();
    // A house is its only home.
    await userEvent.selectOptions(select('Property'), '18 Elm Street');
    expect(select('Home').selectedOptions[0].text).toBe('Whole property');
    mocks.invite.mockResolvedValue({ saved: true, id: 'inv', mail: 'sent' });
    await pressButton('Send invitation');
    await waitFor(() =>
      expect(assign).toHaveBeenCalledExactlyOnceWith('/applications/invitations/inv'),
    );
    const [unit, key, data] = mocks.invite.mock.lastCall!;
    expect([unit, key, Object.fromEntries(data)]).toEqual([
      'e1',
      'key',
      { name: 'Sam Rivers', email: 'sam@example.com' },
    ]);
  });

  it('starts with the home it was opened for, and says why nobody can be invited', () => {
    show({ building: 'maple', unit: 'm2', unavailable: 'Links to apply aren’t set up.' });
    expect(select('Home').selectedOptions[0].text).toBe('Unit 1B');
    expect(screen.getByText('Links to apply aren’t set up.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Send invitation' })).toHaveProperty(
      'disabled',
      true,
    );
    expect(screen.getByRole('link', { name: 'Cancel' }).getAttribute('href')).toBe('/applications');
  });
});

describe('a report that was made elsewhere', () => {
  const facts = {
    ...{ name: 'Bo Li', incomeCents: 410_000, credit: null },
    ...{ background: null, evictions: null },
  };

  it('is written down once they agreed to it, and then shown', async () => {
    render(<AddReport application="bo" facts={facts} asks after="/applications/result?x=1" />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await pressButton('Add report');
    const dialog = within(screen.getByRole('dialog', { name: 'Report on Bo Li' }));
    expect(dialog.getByLabelText<HTMLInputElement>('Monthly income').value).toBe('4,100');
    mocks.report.mockResolvedValueOnce({ problems: { agreed: 'They have to agree to it first.' } });
    await pressButton('Save report');
    expect(await dialog.findByText('They have to agree to it first.')).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole('checkbox'));
    await userEvent.selectOptions(dialog.getByLabelText('Evictions'), 'Review');
    mocks.report.mockResolvedValueOnce({ saved: true });
    await pressButton('Save report');
    await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith('/applications/result?x=1'));
    const [id, data] = mocks.report.mock.lastCall!;
    expect([id, Object.fromEntries(data)]).toEqual([
      'bo',
      { income: '4,100', credit: '', background: '', evictions: 'review', agreed: 'on' },
    ]);
  });

  it('asks for no word of theirs where the app has it already', async () => {
    render(<AddReport application="bo" facts={facts} asks={false} after="/applications" />);
    await pressButton('Add report');
    expect(screen.queryByRole('checkbox')).toBeNull();
    await pressButton('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('a page that was opened for one building', () => {
  const scope = { propertyId: 'maple', propertyName: 'Maple Court' };
  const show = async (given: object | null) => {
    mocks.scope.mockResolvedValue(given);
    const line = await ScopeLine({ organizationId: 'org', filter: {}, tab: 'payments' });
    return render(line);
  };

  it('names the building or the home, and leads to all of them', async () => {
    await show({ ...scope, unitId: 'm1', unitNumber: '1A', unitIsImplicit: false });
    const [here, everything] = screen.getAllByRole('link');
    expect(here.textContent).toMatch(/^Maple Court\s*·\s*Unit 1A$/);
    expect(here.getAttribute('href')).toBe('/properties/maple/payments?unit=m1');
    expect([everything.textContent, everything.getAttribute('href')]).toEqual([
      'Show all',
      '/payments',
    ]);
    cleanup();
    await show({ ...scope, unitId: 'e1', unitNumber: '1', unitIsImplicit: true });
    expect(screen.getAllByRole('link')[0].textContent).toBe('Maple Court');
  });

  it('says nothing on the page of all homes', async () => {
    const { container } = await show(null);
    expect(container.childElementCount).toBe(0);
  });
});
