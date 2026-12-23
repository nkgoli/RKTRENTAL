// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  start: vi.fn(),
  template: vi.fn(),
  state: vi.fn(),
  prepare: vi.fn(),
  email: vi.fn(),
  chooseOwner: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/new/actions', () => ({
  saveLeaseDraftAction: mocks.save,
  startLeaseAction: mocks.start,
  saveTemplateFromDraftAction: mocks.template,
  addStateTemplateAction: mocks.state,
  prepareSigningAction: mocks.prepare,
  emailSignersAction: mocks.email,
}));
vi.mock('@/app/(manager)/leases/actions', () => ({ deleteDraftLeaseAction: vi.fn() }));
vi.mock('@/app/(manager)/owners/actions', () => ({ chooseOwnerAction: mocks.chooseOwner }));
vi.mock('@/components/upload', () => ({ FileUploader: () => <div>Upload files</div> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { LeaseBuilder, type LeaseBuilderProps } from '@/components/lease-builder/LeaseBuilder';
import { ToastProvider } from '@/components/ui';
import type { TemplateItem } from '@/lib/lease-create/templates';
import { STEP } from '@/lib/lease-create/types';
import { smallLease } from '../lease-create/small-lease';
import { browserParts, builderProps, leaseDraft, savedAgain, tenant, withTenant } from './fixture';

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

const show = (extra: TemplateItem[], overrides: Partial<LeaseBuilderProps> = {}) => {
  const template = smallLease(extra);
  const draft = leaseDraft({ ...withTenant, template });
  return render(
    <ToastProvider>
      <LeaseBuilder
        {...builderProps({
          draft,
          templates: [template],
          step: STEP.agreement,
          furthestStep: STEP.review,
          ...overrides,
        })}
      />
    </ToastProvider>,
  );
};
const wording = (title: string) => screen.getByRole('textbox', { name: `${title} wording` });
const button = (name: string | RegExp) => screen.getByRole('button', { name });
/** The tools of the clause being worked on. */
const openMenu = (name: string) => {
  fireEvent.pointerDown(wording(name));
  fireEvent.click(button(`More for ${name}`));
};
const removeClause = (name: string) => {
  openMenu(name);
  fireEvent.click(button('Remove'));
};
const title = (name: string) => screen.getByRole('heading', { level: 2, name });

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  // Wide enough for the values beside the page.
  window.matchMedia = vi.fn(() => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
  mocks.save.mockResolvedValue(savedAgain);
});
afterEach(cleanup);

describe('the agreement', () => {
  it('reads as the lease will, with the lease’s own values', () => {
    const { container } = show([]);
    expect(wording('Rent').textContent).toBe('Rent is $1,600.00 per month.');
    expect(wording('Premises').textContent).toContain(tenant.name);
    expect(container.textContent).not.toMatch(/\{\{|\}\}|lessor|lessee/i);
  });

  it('fills a blank without losing the caret, and Continue leads to it first', async () => {
    const user = userEvent.setup();
    show([aquariums]);
    expect(button('1 to fill in')).toBeTruthy();
    fireEvent.click(button('Continue'));
    const gallons = screen.getByRole('textbox', { name: 'Aquarium limit (gallons)' });
    expect(document.activeElement).toBe(gallons);
    await user.type(gallons, '25');
    expect(gallons).toHaveProperty('value', '25');
    expect(document.activeElement).toBe(gallons);
    expect(wording('Aquariums').textContent).toBe('No aquariums over 25 gallons.');
    expect(screen.queryByRole('button', { name: /to fill in/ })).toBeNull();
    fireEvent.click(button('Continue'));
    expect(title('Review')).toBeTruthy();
  });

  it('will not go on while two terms contradict each other', () => {
    show([lateRent]);
    fireEvent.click(button('Continue'));
    const card = screen.getByRole('dialog', { name: 'Conflicts' });
    expect(card.textContent).toContain('Late fee');
    expect(card.textContent).toContain('$75.00');
    expect(card.textContent).toContain('$90');
    // One click makes the second clause follow the lease.
    fireEvent.click(within(card).getByRole('button', { name: 'Use field' }));
    expect(wording('Late rent').textContent).toBe('Tenant will pay a late fee of $75.00.');
    expect(screen.queryByRole('button', { name: '1 conflict' })).toBeNull();
    fireEvent.click(button('Continue'));
    expect(title('Review')).toBeTruthy();
  });

  it('removes a clause on this lease only, with a way back', () => {
    show([aquariums]);
    removeClause('Aquariums');
    expect(screen.queryByRole('textbox', { name: 'Aquariums wording' })).toBeNull();
    // Its blank went with it.
    expect(screen.queryByRole('button', { name: /to fill in/ })).toBeNull();
    const toast = screen.getByText('Aquariums removed').closest<HTMLElement>('.toast')!;
    fireEvent.click(within(toast).getByRole('button', { name: 'Undo' }));
    expect(wording('Aquariums')).toBeTruthy();
  });

  it('leads back to the answer a clause comes from, and keeps what the lease charges', () => {
    show([
      { ...clause('no-pets', 'No pets', 'Tenant may not keep a pet.'), includeWhen: 'NO_PETS' },
    ]);
    openMenu('Late fee');
    expect(button('Change in Rent')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    openMenu('No pets');
    expect(button('Remove')).toBeTruthy();
    fireEvent.click(button('Change in Details'));
    expect(title('Details')).toBeTruthy();
  });

  it('switches to the lease written for the home’s state', async () => {
    const texas = { ...smallLease(), id: 'texas', name: 'Texas lease', state: 'TX' };
    mocks.state.mockResolvedValue({ template: texas });
    show([aquariums]);
    fireEvent.click(button('Use Texas lease'));
    await screen.findByText('Texas lease applied');
    expect(mocks.state).toHaveBeenCalledWith('TX');
    expect(screen.getByRole('combobox', { name: 'Template' })).toHaveProperty('value', 'texas');
    expect(screen.queryByRole('textbox', { name: 'Aquariums wording' })).toBeNull();
  });

  it('keeps this lease’s wording as a template', async () => {
    const user = userEvent.setup();
    show([aquariums]);
    expect(screen.queryByRole('button', { name: 'Save as template' })).toBeNull();
    removeClause('Aquariums');
    fireEvent.click(button('Save as template'));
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
});

describe('going back to the template', () => {
  it('takes every change to the wording back at once, and can undo that', async () => {
    show([aquariums, lateRent]);
    expect(screen.queryByRole('button', { name: 'Reset to template' })).toBeNull();
    removeClause('Aquariums');
    removeClause('Late rent');
    fireEvent.click(button('Reset to template'));
    expect(wording('Aquariums')).toBeTruthy();
    expect(wording('Late rent')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Reset to template' })).toBeNull();
    const toast = (await screen.findByText('Back to the template’s wording')).closest('.toast');
    fireEvent.click(within(toast as HTMLElement).getByRole('button', { name: 'Undo' }));
    expect(screen.queryByRole('textbox', { name: 'Aquariums wording' })).toBeNull();
    expect(screen.queryByRole('textbox', { name: 'Late rent wording' })).toBeNull();
  });
});

describe('review', () => {
  const review = (overrides: Partial<LeaseBuilderProps> = {}, extra: TemplateItem[] = []) =>
    show(extra, { step: STEP.review, ...overrides });
  const signers = () => screen.getByRole('list', { name: 'Signers' });

  it('lists what is left, each a way to its step, and starts nothing until it is done', () => {
    review({}, [aquariums, lateRent]);
    const left = screen.getByRole('region', { name: 'To finish' });
    expect(left.textContent).toContain('Missing: Aquarium limit (gallons).');
    fireEvent.click(button('Start and send for signature'));
    fireEvent.click(button('Start without sending'));
    expect(mocks.start).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(left);
    fireEvent.click(within(left).getByRole('button', { name: /Missing: Aquarium limit/ }));
    expect(title('Agreement')).toBeTruthy();
    expect(document.activeElement).toBe(
      screen.getByRole('textbox', { name: 'Aquarium limit (gallons)' }),
    );
  });

  it('sends the lease and shows who signs next', async () => {
    mocks.start.mockResolvedValue({ ok: true, leaseId: 'draft-synthetic', sent: true });
    review();
    expect(within(signers()).getAllByText('Ready')).toHaveLength(2);
    fireEvent.click(button('Start and send for signature'));
    expect(await screen.findByRole('heading', { name: 'Lease sent' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Awaiting signatures');
    // Nobody is emailed, so the way to sign has to be passed on.
    expect(screen.getByText('Share the signing link. It isn’t emailed.')).toBeTruthy();
    expect(button('Copy signing link')).toBeTruthy();
    expect(
      within(signers())
        .getAllByRole('listitem')
        // Each row opens with the person's initials.
        .map((row) => row.textContent),
    ).toEqual([
      `ST${tenant.name}TenantWaiting`,
      'SOSynthetic OwnerLandlord, for Synthetic RentalsWaiting',
    ]);
    expect(screen.queryByRole('link', { name: 'Sign now' })).toBeNull();
    expect(mocks.start).toHaveBeenCalledWith(
      expect.objectContaining({ leaseId: 'draft-synthetic', send: true }),
    );
    expect(screen.getByRole('link', { name: 'View lease' }).getAttribute('href')).toBe(
      '/leases/draft-synthetic',
    );
  });

  it('shows what became of each email, and shares the link only when one is missing', async () => {
    const mail = (state: string, tenantId: string | null = tenant.id) => ({
      tenantId,
      name: tenantId ? tenant.name : 'Synthetic Owner',
      mail: { state, at: '2034-12-01T12:00:00.000Z', id: `mail-${tenantId}` },
    });
    const states = () =>
      within(signers())
        .getAllByRole('listitem')
        .map((row) => row.lastElementChild?.textContent);
    const send = async (...emailed: ReturnType<typeof mail>[]) => {
      cleanup();
      mocks.start.mockResolvedValue({ ok: true, leaseId: 'draft-synthetic', sent: true, emailed });
      review();
      fireEvent.click(button('Start and send for signature'));
      await screen.findByRole('heading', { name: /^Lease (sent|started)/ });
      return states();
    };
    const share = () => screen.queryByRole('button', { name: 'Copy signing link' });

    expect(await send(mail('sent'), mail('sent', null))).toEqual([
      'Emailed Dec 1, 2034',
      'Emailed Dec 1, 2034',
    ]);
    expect(share()).toBeNull();
    expect(screen.queryByText(/isn’t emailed|aren’t sent/)).toBeNull();

    await send(mail('kept'), mail('kept', null));
    expect(screen.getByText('Sandbox: emails aren’t sent.')).toBeTruthy();
    const view = within(signers()).getByRole('link', { name: `View email to ${tenant.name}` });
    expect(view.getAttribute('href')).toBe(`/sandbox/mail/mail-${tenant.id}`);
    expect(share()).toBeNull();

    // One of them does not know yet: that comes first, with the way to put it right.
    expect(await send(mail('failed'), mail('sent', null))).toEqual([
      'Email failed',
      'Emailed Dec 1, 2034',
    ]);
    expect(screen.getByRole('heading', { name: 'Lease started, email failed' })).toBeTruthy();
    const problem = `The email to ${tenant.name} failed.`;
    expect(screen.getByRole('alert').textContent).toBe(problem);
    expect(share()).toBeTruthy();
    const why = 'The mail server can’t be reached.';
    mocks.email.mockResolvedValueOnce({
      message: `${problem} ${why}`,
      emailed: [
        { ...mail('failed'), mail: { ...mail('failed').mail, problem: why } },
        { ...mail('sent', null), before: true },
      ],
    });
    fireEvent.click(button('Email signers'));
    // The list says whose email failed; this only has to say why.
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(why));
    mocks.email.mockResolvedValueOnce({
      ok: true,
      emailed: [mail('sent'), { ...mail('sent', null), before: true }],
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Email signers' }));
    expect(await screen.findByRole('heading', { name: 'Lease sent' })).toBeTruthy();
    expect(states()).toEqual(['Emailed Dec 1, 2034', 'Emailed Dec 1, 2034']);
    // Only the one who was missing got an email.
    expect(await screen.findByText(`Emailed ${tenant.name}`)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Email signers' })).toBeNull();
    expect(share()).toBeNull();
  });

  it('starts without sending and offers to send it', async () => {
    mocks.start.mockResolvedValue({ ok: true, leaseId: 'draft-synthetic', sent: false });
    const you = { name: 'Synthetic Owner', email: 'owner@example.test', role: 'OWNER', you: true };
    review({ owner: you });
    fireEvent.click(button('Start without sending'));
    expect(await screen.findByRole('heading', { name: 'Lease started' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Active');
    expect(screen.queryByRole('list', { name: 'Signers' })).toBeNull();
    mocks.prepare.mockResolvedValueOnce({ message: 'The owner has no account.' });
    // It has started by now, so this one only sends it.
    fireEvent.click(button('Send for signature'));
    expect((await screen.findByRole('alert')).textContent).toBe('The owner has no account.');
    mocks.prepare.mockResolvedValueOnce({ ok: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Send for signature' }));
    expect(await screen.findByRole('heading', { name: 'Lease sent' })).toBeTruthy();
    // Whoever signs for the landlord and is sitting here can do it now.
    expect(screen.getByRole('link', { name: 'Sign now' }).getAttribute('href')).toBe(
      '/sign/leases/draft-synthetic',
    );
  });

  it('says so when it started but could not be sent', async () => {
    mocks.start.mockResolvedValue({
      ok: true,
      leaseId: 'draft-synthetic',
      sent: false,
      message: 'Signing is not set up.',
    });
    review();
    fireEvent.click(button('Start and send for signature'));
    expect(await screen.findByRole('heading', { name: 'Lease started, not sent' })).toBeTruthy();
    expect(screen.getByText('Signing is not set up.')).toBeTruthy();
  });

  it('does not send while someone cannot sign, though the lease can still start', async () => {
    mocks.start.mockResolvedValue({ ok: true, leaseId: 'draft-synthetic', sent: false });
    const problem = 'Email used by another login';
    review({ tenants: [{ ...tenant, problem }] });
    expect(signers().textContent).toContain(problem);
    // Their email and login are on their own page.
    const fix = within(signers()).getByRole('link', { name: 'Open tenant' });
    expect(fix.getAttribute('href')).toBe(`/tenants/${tenant.id}#login`);
    fireEvent.click(button('Start and send for signature'));
    expect(screen.getByRole('alert').textContent).toBe(`${tenant.name}: ${problem}.`);
    expect(mocks.start).not.toHaveBeenCalled();
    fireEvent.click(button('Start without sending'));
    expect(await screen.findByRole('heading', { name: 'Lease started' })).toBeTruthy();
  });

  it('offers the owner’s own email when the landlord’s differs', () => {
    review({ owner: { name: 'Synthetic Owner', email: 'boss@example.test', role: 'OWNER' } });
    fireEvent.click(button('Use boss@example.test'));
    expect(within(signers()).getAllByText('Ready')).toHaveLength(2);
  });

  it('finds somebody to sign for the landlord without leaving the lease', async () => {
    const olive = { id: 'olive', name: 'Olive Tran', email: 'olive@example.test' };
    mocks.chooseOwner.mockResolvedValue({
      owner: { name: olive.name, email: olive.email, role: 'OWNER', you: false },
      company: 'Synthetic Rentals',
    });
    const choose = async (lessorName: string) => {
      cleanup();
      const draft = leaseDraft({ ...withTenant, lessorName, lessorEmail: '' });
      review({ owner: null, owners: [olive], draft });
      expect(signers().textContent).toContain('No owner on this property');
      fireEvent.click(button('Choose an owner'));
      fireEvent.click(button(/^Olive Tran/));
      await waitFor(() => expect(within(signers()).getAllByText('Ready')).toHaveLength(2));
      expect(mocks.chooseOwner).toHaveBeenLastCalledWith('property-synthetic', 'olive');
      expect(screen.queryByRole('button', { name: 'Choose an owner' })).toBeNull();
      return within(signers()).getAllByRole('listitem').at(-1)!.textContent;
    };
    // The lease named the company because nobody else was known; now it names the owner.
    expect(await choose('Synthetic Rentals')).toBe(
      'OTOlive TranLandlord · olive@example.testReady',
    );
    // A name somebody typed stays.
    expect(await choose('Olive’s Homes LLC')).toBe(
      'OTOlive TranLandlord, for Olive’s Homes LLC · olive@example.testReady',
    );
  });

  it('shows a refusal, and a newer copy from someone else, without starting twice', async () => {
    mocks.start.mockResolvedValueOnce({
      ok: false,
      message: 'This unit already has an active lease.',
      errors: {},
    });
    review();
    fireEvent.click(button('Start and send for signature'));
    expect((await screen.findByRole('alert')).textContent).toBe(
      'This unit already has an active lease.',
    );
    mocks.start.mockResolvedValueOnce({
      conflict: {
        leaseId: 'draft-synthetic',
        unitId: 'unit-synthetic',
        renewId: null,
        step: 0,
        furthestStep: 0,
        savedAt: '2034-12-01T09:00:00.000Z',
        draft: leaseDraft({ ...withTenant, monthlyRent: '1700' }),
      },
    });
    fireEvent.click(button('Start and send for signature'));
    expect(await screen.findByText('Someone else also changed this lease')).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('Not saved');
    expect(screen.queryByRole('heading', { name: 'Lease sent' })).toBeNull();
    fireEvent.click(button('Load theirs'));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Draft saved'));
    expect(screen.getByRole('region', { name: 'Lease preview' }).textContent).toContain(
      '$1,700.00',
    );
  });
});
