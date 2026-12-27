// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OtherTenant } from '@/lib/leases/people';

type About = (leaseId: string, tenantId: string, form: FormData) => Promise<unknown>;
const mocks = vi.hoisted(() => ({
  others: vi.fn<(leaseId: string) => Promise<OtherTenant[]>>(),
  add: vi.fn<(leaseId: string, form: FormData) => Promise<unknown>>(),
  leave: vi.fn<About>(),
  leaveAll: vi.fn<About>(),
  remove: vi.fn<About>(),
  back: vi.fn<About>(),
  days: vi.fn<About>(),
  primary: vi.fn<(leaseId: string, tenantId: string) => Promise<unknown>>(),
  refresh: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/people-actions', () => ({
  othersToAddAction: mocks.others,
  addPersonAction: mocks.add,
  moveOutPersonAction: mocks.leave,
  moveOutAllAction: mocks.leaveAll,
  removePersonAction: mocks.remove,
  putBackPersonAction: mocks.back,
  changeDaysAction: mocks.days,
  makePrimaryAction: mocks.primary,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: mocks.refresh }) }));

import { LeasePeople, type LeasePerson } from '@/app/(manager)/leases/[id]/LeasePeople';
import { PersonButton } from '@/app/(manager)/leases/PeopleDialogs';
import { ToastProvider } from '@/components/ui';
import type { PeopleView, Renter } from '@/lib/leases/people-fields';
import { browserParts } from '../lease-editor/fixture';
import { pressButton } from '../press';

const renter = (id: string, name: string, change: Partial<Renter> = {}): Renter => ({
  ...{ id, name, since: '2026-12-01', left: null, autopay: false },
  ...change,
});
const alex = renter('alex', 'Alex Rivera');
const casey = renter('casey', 'Casey Rivera');
/** A year that two rent together since December. */
const together: PeopleView = {
  ...{ today: '2027-03-10', start: '2026-12-01', last: '2027-11-30', started: true },
  ...{ people: ['alex', 'casey'], signing: null, signers: [] },
  renters: [alex, casey],
  later: [],
};
const shown = ({ id, name }: Renter, index: number): LeasePerson => ({
  ...{ id, name, email: `${id}@example.test`, isPrimary: index === 0, dates: null },
});

const show = (part: ReactNode) => render(<ToastProvider>{part}</ToastProvider>);
const card = (change: Partial<PeopleView> | null = {}, email = true) => {
  const view = change && { ...together, ...change };
  const people = (view ?? together).renters.map(shown);
  return show(<LeasePeople leaseId="lease-1" people={people} view={view} email={email} />);
};
const dialog = () => screen.getByRole('dialog');
const field = (name: string | RegExp) =>
  within(dialog()).getByLabelText<HTMLInputElement>(name, { selector: 'input' });
const has = (name: string) => within(dialog()).queryByLabelText(name) !== null;
const type = (name: string, value: string) => fireEvent.change(field(name), { target: { value } });
/** What can be done about somebody. */
const choices = (name: string) => {
  const summary = document.querySelector(`summary[aria-label="More about ${name}"]`);
  return [...(summary?.parentElement?.querySelectorAll('li button') ?? [])];
};
const choose = (name: string, what: string) =>
  fireEvent.click(choices(name).find(({ textContent }) => textContent === what)!);
const press = (name: string) => pressButton(name, dialog());
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
/** What an action was given: whom it is about, and what the form said. */
const sent = (action: { mock: { lastCall?: unknown[] } }) =>
  action.mock.lastCall!.map((given) =>
    given instanceof FormData ? Object.fromEntries(given.entries()) : given,
  );

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  mocks.others.mockResolvedValue([]);
  for (const action of [mocks.leave, mocks.leaveAll, mocks.remove, mocks.back, mocks.days])
    action.mockResolvedValue({ saved: true });
  mocks.primary.mockResolvedValue({ saved: true });
  mocks.add.mockResolvedValue({ saved: true, name: 'Robin Hale', emails: [] });
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 2, 10, 12) });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('the tenants of a lease', () => {
  const offered = (name: string) => choices(name).map(({ textContent }) => textContent);

  it('offers what can be done about each of them', () => {
    const joins = renter('robin', 'Robin Hale', { since: '2027-04-01' });
    const left = renter('sam', 'Sam Reed', { left: '2027-02-01' });
    card({ people: ['alex', 'casey', 'robin'], renters: [alex, casey, joins, left] });
    expect(screen.getByRole('button', { name: 'Add tenant' }).textContent).toBe('Add');
    expect(offered('Alex Rivera')).toEqual(['Edit dates', 'Record move-out', 'Remove']);
    expect(offered('Casey Rivera')).toEqual([
      ...['Make primary', 'Edit dates', 'Record move-out', 'Remove'],
    ]);
    // Nobody leaves before they have moved in.
    expect(offered('Robin Hale')).toEqual(['Make primary', 'Edit dates', 'Remove']);
    expect(offered('Sam Reed')).toEqual(['Edit dates', 'Undo move-out']);
  });

  it('offers nothing that would leave nobody', () => {
    card({ people: ['alex'], renters: [alex] });
    expect(offered('Alex Rivera')).toEqual([]);
    expect(screen.getByRole('button', { name: 'Add tenant' })).toBeTruthy();
    cleanup();
    card({ people: ['alex'], renters: [alex, { ...casey, left: '2027-02-01' }] });
    expect(offered('Alex Rivera')).toEqual(['Edit dates']);
    cleanup();
    // Before it begins, nobody has moved out of there.
    card({ started: false, start: '2027-04-01', renters: [alex, casey] });
    expect(offered('Casey Rivera')).toEqual(['Make primary', 'Edit dates', 'Remove']);
    cleanup();
    // A draft has its editor, and what is over stays.
    card(null);
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.getByRole('link', { name: 'Casey Rivera' }).getAttribute('href')).toBe(
      '/tenants/casey',
    );
  });

  it('makes another one the primary tenant at once', async () => {
    card();
    choose('Casey Rivera', 'Make primary');
    expect(await screen.findByText('Primary tenant: Casey Rivera')).toBeTruthy();
    expect(mocks.primary).toHaveBeenCalledExactlyOnceWith('lease-1', 'casey');
    expect(mocks.refresh).toHaveBeenCalledOnce();
    mocks.primary.mockResolvedValue({ problems: {}, message: 'This has changed.' });
    // It is greyed out until the answer to the last one is in.
    await waitFor(() => expect(choices('Casey Rivera')[0].hasAttribute('disabled')).toBe(false));
    choose('Casey Rivera', 'Make primary');
    expect(await screen.findByText('This has changed.')).toBeTruthy();
  });
});

describe('adding a tenant', () => {
  const open = (...given: Parameters<typeof card>) => {
    card(...given);
    fireEvent.click(screen.getByRole('button', { name: 'Add tenant' }));
  };

  it('takes somebody new, from today on', async () => {
    open();
    expect(field('Move-in date').value).toBe('2027-03-10');
    expect([field('Move-in date').min, field('Move-in date').max]).toEqual([
      ...['2026-12-01', '2027-11-30'],
    ]);
    expect(has('Email them a login')).toBe(false);
    expect(has('Add to next lease')).toBe(false);
    type('Name', 'Robin Hale');
    type('Email', 'robin@example.test');
    type('Move-in date', '2027-03-15');
    fireEvent.click(field('Email them a login'));
    await press('Add');
    expect(await screen.findByText('Robin Hale added')).toBeTruthy();
    expect(sent(mocks.add)).toEqual([
      'lease-1',
      {
        ...{ name: 'Robin Hale', email: 'robin@example.test', phone: '' },
        ...{ joined: '2027-03-15', login: 'on' },
      },
    ]);
    await closed();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('offers tenants there are, by the beginning of their names', async () => {
    mocks.others.mockResolvedValue([
      { id: 'robin', name: 'Robin Hale', email: 'robin@example.test' },
      { id: 'robin-2', name: 'Robin Hale', email: null },
      { id: 'elijah', name: 'Elijah Robbins', email: 'price@example.test' },
      { id: 'jo', name: 'Jo Arobi', email: null },
    ]);
    open();
    const offered = () => {
      const group = within(dialog()).queryByRole('group', { name: 'Existing tenants' });
      return group ? within(group).getAllByRole('button') : [];
    };
    expect(mocks.others).toHaveBeenCalledExactlyOnceWith('lease-1');
    type('Name', 'r');
    await waitFor(() => expect(offered()).toEqual([]));
    type('Name', 'ROB');
    await waitFor(() =>
      expect(offered().map(({ textContent }) => textContent)).toEqual([
        'Robin Hale (robin@example.test)',
        'Robin Hale (no email)',
        'Elijah Robbins',
      ]),
    );
    type('Name', 'price@');
    expect(offered()).toHaveLength(1);
    type('Name', 'rob');
    fireEvent.click(offered()[0]);
    // Their own page has the rest.
    for (const gone of ['Name', 'Email', 'Phone', 'Email them a login'])
      expect(has(gone)).toBe(false);
    expect(dialog().textContent).toContain('Robin Halerobin@example.test');
    // It was somebody else.
    await press('Remove Robin Hale');
    expect(field('Name').value).toBe('rob');
    fireEvent.click(offered()[1]);
    await press('Add');
    await screen.findByText('Robin Hale added');
    expect(sent(mocks.add)[1]).toEqual({ tenant: 'robin-2', joined: '2027-03-10' });
  });

  it('works without that list, and without emails', async () => {
    mocks.others.mockRejectedValue(new Error('offline'));
    open({ started: false, start: '2027-04-01' }, false);
    // They all move in on the first day.
    expect(field('Move-in date').value).toBe('2027-04-01');
    type('Name', 'Robin Hale');
    type('Email', 'robin@example.test');
    expect(has('Email them a login')).toBe(false);
    mocks.add.mockResolvedValueOnce({ problems: { email0: 'Casey Rivera has this email.' } });
    await press('Add');
    await waitFor(() => expect(document.activeElement).toBe(field('Email')));
    expect(within(dialog()).getByText('Casey Rivera has this email.')).toBeTruthy();
    expect(field('Email').getAttribute('aria-invalid')).toBe('true');
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('says so when the login could not be sent', async () => {
    const problem = 'Robin Hale: the email could not be sent.';
    mocks.add.mockResolvedValue({ saved: true, name: 'Robin Hale', emails: [problem] });
    open();
    type('Name', 'Robin Hale');
    await press('Add');
    expect(await screen.findByText(problem)).toBeTruthy();
    expect(screen.getByText('Robin Hale added')).toBeTruthy();
  });

  it('asks what becomes of the signatures, and goes on to the next lease', async () => {
    const signed = { signing: 'signed', signers: ['alex', 'casey'] } as const;
    const later = [{ people: ['alex', 'casey'], signing: 'sent', signers: ['alex', 'casey'] }];
    open({ ...signed, signers: [...signed.signers], later: later as PeopleView['later'] });
    expect(field('Add to next lease').checked).toBe(true);
    const again = 'It has to be sent again to be signed.';
    expect(dialog().textContent).toContain(again);
    fireEvent.click(field('Add to next lease'));
    expect(dialog().textContent).not.toContain(again);
    type('Name', 'Robin Hale');
    const wrong = { problems: { signatures: 'Choose one.' } };
    mocks.add.mockResolvedValueOnce(wrong);
    await press('Add');
    const group = within(dialog()).getByRole('radiogroup', { name: 'Signatures' });
    await waitFor(() => expect(document.activeElement).toBe(group));
    expect(group.getAttribute('aria-invalid')).toBe('true');
    fireEvent.click(field('Agreed in writing'));
    expect(group.getAttribute('aria-invalid')).toBeNull();
    expect(within(dialog()).queryByText('Choose one.')).toBeNull();
    await press('Add');
    await screen.findByText('Robin Hale added');
    expect(sent(mocks.add)[1]).toMatchObject({ signatures: 'keep' });
    expect(sent(mocks.add)[1]).not.toHaveProperty('next');
  });
});

describe('a tenant who moves out before the others', () => {
  it('is said with the day, and what stops with it', async () => {
    card({ renters: [alex, { ...casey, since: '2027-01-15', autopay: true }] });
    choose('Casey Rivera', 'Record move-out');
    expect(dialog().textContent).toContain('Casey RiveraRecord move-out');
    expect(dialog().textContent).toContain('Their autopay stops.');
    const day = field('Moved out');
    expect([day.value, day.min, day.max]).toEqual(['2027-03-10', '2027-01-15', '2027-03-10']);
    type('Moved out', '2027-03-05');
    await press('Save');
    expect(await screen.findByText('Move-out recorded')).toBeTruthy();
    expect(sent(mocks.leave)).toEqual(['lease-1', 'casey', { left: '2027-03-05' }]);
    await closed();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('can have left until the lease was over, and no later', () => {
    card({ today: '2028-01-05', last: '2027-11-30' });
    vi.setSystemTime(new Date(2028, 0, 5, 12));
    choose('Casey Rivera', 'Record move-out');
    expect([field('Moved out').value, field('Moved out').max]).toEqual([
      ...['2027-11-30', '2027-11-30'],
    ]);
  });

  it('is off the next lease too, unless it is theirs alone', async () => {
    const later = (...people: string[]) => ({
      people,
      signing: 'signed' as const,
      signers: people,
    });
    card({ later: [later('alex', 'casey')] });
    choose('Casey Rivera', 'Record move-out');
    // Everyone has signed that one.
    expect(within(dialog()).getByRole('radiogroup', { name: 'Signatures' })).toBeTruthy();
    fireEvent.click(field('Sign again'));
    await press('Save');
    await screen.findByText('Move-out recorded');
    expect(sent(mocks.leave)[2]).toEqual({
      ...{ left: '2027-03-10', next: 'on', signatures: 'again' },
    });
    cleanup();
    card({ later: [later('casey')] });
    choose('Casey Rivera', 'Record move-out');
    expect(has('Remove from next lease')).toBe(false);
    expect(within(dialog()).queryByRole('radiogroup')).toBeNull();
  });

  it('says beside the day what is wrong with it', async () => {
    card();
    choose('Casey Rivera', 'Record move-out');
    mocks.leave.mockResolvedValueOnce({ problems: { left: 'This is before they moved in.' } });
    await press('Save');
    await waitFor(() => expect(document.activeElement).toBe(field('Moved out')));
    expect(within(dialog()).getByText('This is before they moved in.')).toBeTruthy();
    mocks.leave.mockResolvedValueOnce({ problems: {}, message: 'This has changed.' });
    await press('Save');
    expect((await screen.findByText('This has changed.')).closest('[role="alert"]')).toBeTruthy();
    mocks.leave.mockRejectedValueOnce(new Error('offline'));
    await press('Save');
    expect(await screen.findByText('The lease could not be saved. Try again.')).toBeTruthy();
    expect(mocks.refresh).not.toHaveBeenCalled();
  });

  it('can come back, with autopay still off', async () => {
    const left = { ...casey, left: '2027-03-05', autopay: true };
    const signed = { signing: 'signed' as const, signers: ['alex', 'casey'] };
    card({ people: ['alex'], renters: [alex, left], ...signed });
    choose('Casey Rivera', 'Undo move-out');
    expect(dialog().textContent).toContain('Undo this move-out?');
    expect(dialog().textContent).toContain('Autopay stays off until they turn it on again.');
    // What was signed names them, so it holds again.
    expect(within(dialog()).queryByRole('radiogroup')).toBeNull();
    await press('Undo move-out');
    expect(await screen.findByText('Move-out undone')).toBeTruthy();
    expect(sent(mocks.back)).toEqual(['lease-1', 'casey', {}]);
  });
});

describe('a tenant who was entered wrong', () => {
  it('is taken off, and the focus goes to what is left', async () => {
    card({ renters: [alex, { ...casey, autopay: true }] });
    choose('Casey Rivera', 'Remove');
    expect(dialog().textContent).toContain('Remove Casey Rivera?');
    expect(dialog().textContent).toContain('As if they had never been on this lease.');
    expect(dialog().textContent).toContain('Their autopay stops.');
    await press('Remove');
    expect(await screen.findByText('Casey Rivera removed')).toBeTruthy();
    expect(sent(mocks.remove)).toEqual(['lease-1', 'casey', {}]);
    await closed();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add tenant' }));
  });

  it('gets other days', async () => {
    const left = { ...casey, since: '2027-01-15', left: '2027-03-05' };
    card({ people: ['alex'], renters: [alex, left] });
    choose('Casey Rivera', 'Edit dates');
    expect([field('Move-in date').value, field('Move-out date').value]).toEqual([
      ...['2027-01-15', '2027-03-05'],
    ]);
    expect([field('Move-in date').max, field('Move-out date').max]).toEqual([
      ...['2027-03-10', '2027-03-10'],
    ]);
    type('Move-out date', '2027-03-01');
    await press('Save');
    expect(await screen.findByText('Dates saved')).toBeTruthy();
    expect(sent(mocks.days)).toEqual([
      ...['lease-1', 'casey', { joined: '2027-01-15', left: '2027-03-01' }],
    ]);
    // Whoever is still there has only moved in, and can do so until the lease ends.
    choose('Alex Rivera', 'Edit dates');
    expect(has('Move-out date')).toBe(false);
    expect([field('Move-in date').min, field('Move-in date').max]).toEqual([
      ...['2026-12-01', '2027-11-30'],
    ]);
  });
});

describe('on their own page', () => {
  const everyone = { value: '2027-02-28', min: '2026-12-01', max: '2027-03-10' };
  const page = (view: Partial<PeopleView> = {}) =>
    show(
      <PersonButton
        {...{ what: 'Record move-out', leaseId: 'lease-1', everyone }}
        view={{ ...together, ...view }}
        person={{ ...casey, autopay: true }}
      />,
    );

  it('asks whether the others left as well', async () => {
    page({ signing: 'signed', signers: ['alex', 'casey'] });
    await pressButton('Record move-out');
    expect(field('Only Casey').checked).toBe(true);
    expect(field('Moved out').value).toBe('2027-03-10');
    expect(within(dialog()).getByRole('radiogroup', { name: 'Signatures' })).toBeTruthy();
    fireEvent.click(field('Everyone'));
    // The lease is over then, with everything that comes with that.
    expect(dialog().textContent).toContain(
      'This ends the lease. Unpaid rent for later days comes off.',
    );
    expect(dialog().textContent).not.toContain('Their autopay stops.');
    expect(within(dialog()).queryByRole('radiogroup', { name: 'Signatures' })).toBeNull();
    await press('Save');
    expect(await screen.findByText('Move-out recorded')).toBeTruthy();
    expect(sent(mocks.leaveAll)).toEqual([
      ...['lease-1', 'casey', { who: 'all', left: '2027-03-10' }],
    ]);
    expect(mocks.leave).not.toHaveBeenCalled();
    await closed();
    expect(mocks.refresh).toHaveBeenCalledOnce();
  });

  it('leaves the lease to the others otherwise', async () => {
    page();
    await pressButton('Record move-out');
    await press('Save');
    await screen.findByText('Move-out recorded');
    expect(sent(mocks.leave)[2]).toEqual({ who: 'one', left: '2027-03-10' });
    expect(mocks.leaveAll).not.toHaveBeenCalled();
  });
});
