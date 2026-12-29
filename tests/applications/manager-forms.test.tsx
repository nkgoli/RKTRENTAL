// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  ...{ invite: vi.fn(), report: vi.fn(), remove: vi.fn(), scope: vi.fn() },
}));
vi.mock('@/app/(manager)/leasing/actions', () => ({
  inviteAction: mocks.invite,
  saveReportAction: mocks.report,
  removeReportAction: mocks.remove,
}));
vi.mock('@/lib/local-day', () => ({ localToday: () => '2026-12-28' }));
vi.mock('@/lib/workspace/scope', () => ({ loadWorkspaceScope: mocks.scope }));
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));

import { AddReport } from '@/components/applications/AddReport';
import { InvitePerson } from '@/components/applications/InvitePerson';
import { ToastProvider } from '@/components/ui';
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
  const show = (over: Partial<Parameters<typeof AddReport>[0]> = {}) =>
    render(
      <ToastProvider>
        <AddReport
          {...{ application: 'bo', facts, made: null, asks: false }}
          scope={{ propertyId: 'maple' }}
          {...over}
        />
      </ToastProvider>,
    );
  const input = (name: string) => screen.getByLabelText<HTMLInputElement>(name).value;
  const shown = (notice: string) => `/applications?propertyId=maple&applicant=bo&notice=${notice}`;

  it('is written down once they agreed to it, and then shown', async () => {
    show({ asks: true });
    expect(screen.queryByRole('dialog')).toBeNull();
    await pressButton('Add report');
    const dialog = within(screen.getByRole('dialog', { name: 'Report on Bo Li' }));
    expect(input('Monthly income')).toBe('4,100');
    // It was made today, unless somebody says otherwise.
    expect(input('Report date')).toBe('2026-12-28');
    expect(dialog.queryByRole('button', { name: 'Remove' })).toBeNull();
    mocks.report.mockResolvedValueOnce({ problems: { agreed: 'They have to agree to it first.' } });
    await pressButton('Save report');
    expect(await dialog.findByText('They have to agree to it first.')).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
    await userEvent.click(dialog.getByRole('checkbox'));
    await userEvent.selectOptions(dialog.getByLabelText('Evictions'), 'Review');
    mocks.report.mockResolvedValueOnce({ saved: true });
    await pressButton('Save report');
    await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(shown('report')));
    const [id, data] = mocks.report.mock.lastCall!;
    expect([id, Object.fromEntries(data)]).toEqual([
      'bo',
      {
        ...{ income: '4,100', credit: '', background: '', evictions: 'review' },
        ...{ madeOn: '2026-12-28', agreed: 'on' },
      },
    ]);
  });

  it('asks for no word of theirs where the app has it already', async () => {
    show();
    await pressButton('Add report');
    expect(screen.queryByRole('checkbox')).toBeNull();
    await pressButton('Cancel');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('can be put right', async () => {
    show({ made: '2026-12-20', facts: { ...facts, credit: 688, background: 'clear' } });
    await pressButton('Edit report');
    const dialog = within(screen.getByRole('dialog', { name: 'Edit report' }));
    expect(['Credit score', 'Background', 'Report date'].map(input)).toEqual([
      ...['688', 'clear', '2026-12-20'],
    ]);
    // They have agreed to it already.
    expect(dialog.queryByRole('checkbox')).toBeNull();
    mocks.report.mockResolvedValueOnce({ problems: { madeOn: 'This date is in the future.' } });
    await pressButton('Save');
    expect(await dialog.findByText('This date is in the future.')).toBeTruthy();
    mocks.report.mockResolvedValueOnce({ saved: true });
    await pressButton('Save');
    await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(shown('report')));
    expect(mocks.report.mock.lastCall![0]).toBe('bo');
  });

  it('can be removed again, after a question', async () => {
    show({ made: '2026-12-20' });
    await pressButton('Edit report');
    await pressButton('Remove');
    const question = () => screen.getByRole('dialog', { name: 'Remove this report?' });
    expect(mocks.remove).not.toHaveBeenCalled();
    mocks.remove.mockResolvedValueOnce({
      ...{ problems: {}, message: 'This application has been decided already.' },
    });
    await pressButton('Remove', question());
    expect(await screen.findByText('This application has been decided already.')).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
    await pressButton('Remove');
    mocks.remove.mockResolvedValueOnce({ saved: true });
    await pressButton('Remove', question());
    await waitFor(() => expect(assign).toHaveBeenCalledExactlyOnceWith(shown('removed')));
    expect(mocks.remove).toHaveBeenLastCalledWith('bo');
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
