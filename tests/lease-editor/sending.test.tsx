// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  start: vi.fn(),
  prepare: vi.fn(),
  email: vi.fn(),
  chooseOwner: vi.fn(),
  onPaper: vi.fn<(leaseId: string, form: FormData) => Promise<unknown>>(),
}));
vi.mock('@/app/(manager)/leases/new/actions', () => ({
  saveLeaseDraftAction: mocks.save,
  startLeaseAction: mocks.start,
  prepareSigningAction: mocks.prepare,
  emailSignersAction: mocks.email,
}));
vi.mock('@/app/(manager)/leases/actions', () => ({ deleteDraftLeaseAction: vi.fn() }));
vi.mock('@/app/(manager)/leases/paper-actions', () => ({ signedOnPaperAction: mocks.onPaper }));
vi.mock('@/app/(manager)/owners/actions', () => ({ chooseOwnerAction: mocks.chooseOwner }));
vi.mock('@/components/upload', () => ({ FileUploader: () => <div>Upload files</div> }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }));

import { LeaseEditor, type LeaseEditorProps } from '@/components/lease-editor/LeaseEditor';
import { ToastProvider } from '@/components/ui';
import type { TemplateItem } from '@/lib/lease-create/templates';
import { smallLease } from '../lease-create/small-lease';
import { browserParts, editorProps, leaseDraft, savedAgain, tenant, withTenant } from './fixture';

const aquariums: TemplateItem = {
  id: 'aquariums',
  title: 'Aquariums',
  body: 'No aquariums over {{aquarium_gallons}} gallons.',
  section: 'CLAUSE',
  order: 0,
  required: false,
  includeWhen: 'ALWAYS',
};
const show = (overrides: Partial<LeaseEditorProps> = {}) =>
  render(
    <ToastProvider>
      <LeaseEditor {...editorProps({ draft: leaseDraft(withTenant), ...overrides })} />
    </ToastProvider>,
  );
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const dialog = () => screen.getByRole('dialog', { name: 'Send to sign' });
const closed = () => expect(screen.queryByRole('dialog', { name: 'Send to sign' })).toBeNull();
/** Opens the last look before it goes out. */
const review = (overrides: Partial<LeaseEditorProps> = {}) => {
  show(overrides);
  press('Send to sign');
  return dialog();
};
const send = () => fireEvent.click(within(dialog()).getByRole('button', { name: 'Send' }));
const startOnly = () =>
  fireEvent.click(within(dialog()).getByRole('button', { name: 'Start without sending' }));
const signers = () => screen.getByRole('list', { name: 'Signers' });
/** What became of it, once it has started. */
const became = (title: string) => screen.findByRole('group', { name: title });
const status = () => screen.getAllByRole('status')[0].textContent;

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  mocks.save.mockResolvedValue(savedAgain);
});
afterEach(cleanup);

describe('before it goes out', () => {
  it('lists what is left, each a way to its control, and starts nothing until it is done', () => {
    const template = smallLease([aquariums]);
    show({
      draft: leaseDraft({ template, monthlyRent: '', lessorAddress: '', startDate: '' }),
      templates: [template],
    });
    press('Send to sign');
    closed();
    const left = screen.getByRole('region', { name: 'To finish' });
    expect(
      within(left)
        .getAllByRole('button')
        .map((entry) => entry.textContent),
    ).toEqual([
      'Select at least one tenant.',
      'Enter a valid start date.',
      'Enter a monthly rent greater than zero.',
      'Enter the landlord’s address.',
      'Missing: Aquarium limit (gallons).',
    ]);
    // The first of them is where the keyboard is now.
    const search = screen.getByRole('searchbox', { name: 'Search tenants by name or email' });
    expect(document.activeElement).toBe(search);
    expect(search.getAttribute('aria-invalid')).toBe('true');
    for (const [problem, label] of [
      ['Enter a valid start date.', 'Starts'],
      ['Enter a monthly rent greater than zero.', 'Each month'],
      ['Enter the landlord’s address.', 'Address'],
      ['Missing: Aquarium limit (gallons).', 'Aquarium limit (gallons)'],
    ]) {
      fireEvent.click(within(left).getByRole('button', { name: problem }));
      expect(document.activeElement).toBe(screen.getByLabelText(label));
    }
    expect(mocks.start).not.toHaveBeenCalled();
  });

  it('leads to a clause without wording', () => {
    const draft = leaseDraft(withTenant);
    show({
      draft: {
        ...draft,
        termOverrides: { extra: { section: 'CLAUSE', title: 'Garden', body: '', included: true } },
      },
    });
    press('Send to sign');
    closed();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Garden wording' }));
    expect(screen.getByText('Add wording.')).toBeTruthy();
  });

  it('shows who signs, what is charged, what goes with it and what to look at again', () => {
    const file = { sizeBytes: 9, kind: 'ADDENDUM' as const };
    const box = within(
      review({
        // Two months’ rent as a deposit is more than California allows.
        draft: leaseDraft({
          ...withTenant,
          propertyState: 'CA',
          deposit: '3200',
          tenantUtilities: [],
          startDate: '2035-01-15',
        }),
        files: [
          { ...file, id: 'rules', name: 'House rules.pdf' },
          { ...file, id: 'scan', name: 'Old lease.pdf', kind: 'LEASE' },
          { ...file, id: 'pool', name: 'Pool rules.pdf', sent: true, leftOut: true },
        ],
      }),
    );
    expect(
      within(signers())
        .getAllByRole('listitem')
        .map((row) => row.textContent),
    ).toEqual([
      `ST${tenant.name}Tenant · ${tenant.email}Ready`,
      'SOSynthetic OwnerLandlord, for Synthetic Rentals · owner@example.testReady',
    ]);
    const charges = box.getByTestId('charges-preview');
    expect(charges.textContent).toContain('Prorated rent · January');
    // $877.42 of January and the deposit.
    expect(within(charges).getByText('Due at move-in').closest('tr')?.textContent).toContain(
      '$4,077.42',
    );
    expect(within(charges).getByText('Next rent').closest('tr')?.textContent).toContain(
      'February 1, 2035',
    );
    expect(box.getByText('House rules.pdf')).toBeTruthy();
    expect(box.queryByText('Old lease.pdf')).toBeNull();
    expect(box.queryByText('Pool rules.pdf')).toBeNull();
    fireEvent.click(box.getByRole('button', { name: 'Utilities Nobody pays them' }));
    closed();
    expect(document.activeElement).toBe(button('Utilities'));
    press('Send to sign');
    fireEvent.click(
      within(dialog()).getByRole('button', { name: /^Deposit California limit: \$1,600\.00/ }),
    );
    expect(document.activeElement).toBe(screen.getByLabelText('Deposit'));
  });

  it('counts a first rent that falls on the start date', () => {
    const box = within(review({ draft: leaseDraft({ ...withTenant, startDate: '2035-02-01' }) }));
    const charges = within(box.getByTestId('charges-preview'));
    expect(charges.getByText('February rent')).toBeTruthy();
    expect(charges.getByText('Due at move-in').closest('tr')?.textContent).toContain('$3,200.00');
    expect(charges.getByText('Next rent').closest('tr')?.textContent).toContain('March 1, 2035');
  });

  it('does not send while someone cannot sign, though the lease can still start', async () => {
    mocks.start.mockResolvedValue({ ok: true, leaseId: 'draft-synthetic', sent: false });
    const problem = 'Email used by another login';
    review({ tenants: [{ ...tenant, problem }] });
    expect(signers().textContent).toContain(problem);
    // Their email and login are on their own page.
    const fix = within(signers()).getByRole('link', { name: 'Open tenant' });
    expect(fix.getAttribute('href')).toBe(`/tenants/${tenant.id}#login`);
    send();
    expect(within(dialog()).getByRole('alert').textContent).toBe(`${tenant.name}: ${problem}.`);
    expect(mocks.start).not.toHaveBeenCalled();
    startOnly();
    expect(await became('Lease started')).toBeTruthy();
  });

  it('offers the owner’s own email when the landlord’s differs', () => {
    review({ owner: { name: 'Synthetic Owner', email: 'boss@example.test', role: 'OWNER' } });
    expect(within(signers()).getAllByText('Ready')).toHaveLength(1);
    press('Use boss@example.test');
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
      fireEvent.click(within(dialog()).getByRole('button', { name: 'Choose an owner' }));
      press(/^Olive Tran/);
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

  it('has the way to an owner where the lease asks for the landlord’s email', async () => {
    mocks.chooseOwner.mockResolvedValue({
      owner: { name: 'Olive Tran', email: 'olive@example.test', role: 'OWNER', you: false },
      company: 'Synthetic Rentals',
    });
    const notices = { section: 'CLAUSE', title: 'Notices', included: true } as const;
    show({
      owner: null,
      owners: [{ id: 'olive', name: 'Olive Tran', email: 'olive@example.test' }],
      draft: leaseDraft({
        ...withTenant,
        lessorEmail: '',
        termOverrides: { notices: { ...notices, body: 'Write to {{landlord_email}}.' } },
      }),
    });
    press('Send to sign');
    closed();
    press(/^Missing: Landlord email/);
    expect(document.activeElement).toBe(screen.getByLabelText('Email'));
    press('Choose an owner');
    press(/^Olive Tran/);
    await waitFor(() =>
      expect((screen.getByLabelText('Email') as HTMLInputElement).value).toBe('olive@example.test'),
    );
    expect(screen.queryByRole('button', { name: 'Choose an owner' })).toBeNull();
    press('Send to sign');
    expect(within(signers()).getAllByText('Ready')).toHaveLength(2);
  });

  it('shows a refusal, and a newer copy from someone else, without starting twice', async () => {
    mocks.start.mockResolvedValueOnce({
      ok: false,
      message: 'This unit already has an active lease.',
      errors: {},
    });
    review();
    send();
    expect((await within(dialog()).findByRole('alert')).textContent).toBe(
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
    send();
    expect(await screen.findByText('Someone else also changed this lease')).toBeTruthy();
    closed();
    expect(status()).toBe('Not saved');
    press('Load theirs');
    await waitFor(() => expect(status()).toBe('Saved'));
    expect(screen.getByRole('article').textContent).toContain('$1,700.00');
    expect(screen.getByLabelText('Each month')).toHaveProperty('value', '$1,700');
  });
});

describe('once it has started', () => {
  it('shows who signs next', async () => {
    mocks.start.mockResolvedValue({ ok: true, leaseId: 'draft-synthetic', sent: true });
    review();
    expect(within(signers()).getAllByText('Ready')).toHaveLength(2);
    send();
    const sent = await became('Lease sent');
    expect(document.activeElement).toBe(sent);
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
    // It can be read, and no longer changed.
    const lease = within(screen.getByRole('group', { name: 'Lease' }));
    expect(lease.getByRole('article').textContent).toContain('Rent is $1,600.00 per month.');
    expect(lease.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('complementary', { name: 'Terms' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send to sign' })).toBeNull();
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
    const sending = async (title: string, ...emailed: ReturnType<typeof mail>[]) => {
      cleanup();
      mocks.start.mockResolvedValue({ ok: true, leaseId: 'draft-synthetic', sent: true, emailed });
      review();
      send();
      await became(title);
      return states();
    };
    const share = () => screen.queryByRole('button', { name: 'Copy signing link' });

    expect(await sending('Lease sent', mail('sent'), mail('sent', null))).toEqual([
      'Emailed Dec 1, 2034',
      'Emailed Dec 1, 2034',
    ]);
    expect(share()).toBeNull();
    expect(screen.queryByText(/isn’t emailed|aren’t sent/)).toBeNull();

    await sending('Lease sent', mail('kept'), mail('kept', null));
    expect(screen.getByText('Sandbox: emails aren’t sent.')).toBeTruthy();
    const view = within(signers()).getByRole('link', { name: `View email to ${tenant.name}` });
    expect(view.getAttribute('href')).toBe(`/sandbox/mail/mail-${tenant.id}`);
    expect(share()).toBeNull();

    // One of them does not know yet: that comes first, with the way to put it right.
    expect(
      await sending('Lease started, email failed', mail('failed'), mail('sent', null)),
    ).toEqual(['Email failed', 'Emailed Dec 1, 2034']);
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
    press('Email signers');
    // The list says whose email failed; this only has to say why.
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe(why));
    mocks.email.mockResolvedValueOnce({
      ok: true,
      emailed: [mail('sent'), { ...mail('sent', null), before: true }],
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Email signers' }));
    expect(await became('Lease sent')).toBeTruthy();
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
    startOnly();
    expect(await became('Lease started')).toBeTruthy();
    expect(screen.queryByRole('list', { name: 'Signers' })).toBeNull();
    mocks.prepare.mockResolvedValueOnce({ message: 'The owner has no account.' });
    // It has started by now, so this one only sends it.
    press('Send for signature');
    expect((await screen.findByRole('alert')).textContent).toBe('The owner has no account.');
    mocks.prepare.mockResolvedValueOnce({ ok: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Send for signature' }));
    const sent = await became('Lease sent');
    // That it went out is news again.
    expect(document.activeElement).toBe(sent);
    // Whoever signs for the landlord and is sitting here can do it now.
    expect(screen.getByRole('link', { name: 'Sign now' }).getAttribute('href')).toBe(
      '/sign/leases/draft-synthetic',
    );
  });

  it('starts without sending, and is signed by hand', async () => {
    mocks.start.mockResolvedValue({ ok: true, leaseId: 'draft-synthetic', sent: false });
    mocks.onPaper.mockResolvedValue({ saved: true });
    review();
    startOnly();
    await became('Lease started');
    const print = screen.getByRole('link', { name: 'Print lease (opens in a new tab)' });
    expect(print.getAttribute('href')).toBe('/leases/draft-synthetic/print');
    press('Signed on paper');
    press('Save');
    const signed = await became('Lease signed');
    expect(document.activeElement).toBe(signed);
    expect(mocks.onPaper).toHaveBeenCalledWith('draft-synthetic', expect.any(FormData));
    // Nothing is left to do but to look at it.
    expect(within(signed).queryAllByRole('button')).toEqual([]);
    expect(within(signed).getByRole('link').textContent).toBe('View lease');
  });

  it('says so when it started but could not be sent', async () => {
    mocks.start.mockResolvedValue({
      ok: true,
      leaseId: 'draft-synthetic',
      sent: false,
      message: 'Signing is not set up.',
    });
    review();
    send();
    expect(await became('Lease started, not sent')).toBeTruthy();
    expect(screen.getByText('Signing is not set up.')).toBeTruthy();
  });
});
