// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ find: vi.fn(), mode: vi.fn() }));
vi.mock('@/lib/db/client', () => ({ db: { applicationInvitation: { findFirst: mocks.find } } }));
vi.mock('@/lib/listings/apply', () => ({ applyMode: mocks.mode }));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => ({ organizationId: 'org', subjectId: 'manager', role: 'MANAGER' }),
}));
vi.mock('@/components/shell/PageHeader', () => ({
  PageHeader: ({ title, meta }: { title: string; meta: string }) => (
    <header>
      <h1>{title}</h1>
      <p>{meta}</p>
    </header>
  ),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('not found');
  },
  useRouter: () => ({ refresh: vi.fn() }),
}));
vi.mock('@/app/(manager)/leasing/actions', () => ({
  homesToLetAction: vi.fn(),
  saveInvitationAction: vi.fn(),
  withdrawInvitationAction: vi.fn(),
}));

import InvitationPage from '@/app/(manager)/applications/invitations/[id]/page';
import { ToastProvider } from '@/components/ui';
import { createInvitationToken } from '@/lib/applications/invitation-policy';
import { browserParts } from '../lease-editor/fixture';

const NOW = new Date('2026-12-28T18:00:00Z');
const at = (hours: number) => new Date(NOW.getTime() + hours * 3_600_000);

/** Elena was asked to apply for Maple Court 1A yesterday. No email has gone out. */
const invitation = () => ({
  ...{ id: 'invitation', organizationId: 'org', unitId: 'm1', createdBy: 'manager' },
  ...{ applicantName: 'Elena Vargas', applicantEmail: 'elena@example.test', generation: 1 },
  ...{ draftName: null as string | null, draftSavedAt: null as Date | null },
  ...{ submittedAt: null as Date | null, createdAt: at(-24), expiresAt: at(144) },
  tokenCipher: createInvitationToken().tokenCipher,
  organization: { name: 'Harbor Homes' },
  unit: {
    ...{ id: 'm1', propertyId: 'maple', number: '1A', isImplicit: false, status: 'VACANT' },
    property: { id: 'maple', name: 'Maple Court', archivedAt: null as Date | null },
    listing: null,
  },
  attempts: [] as { id: string; generation: number; status: string; createdAt: Date }[],
  application: null as null | { id: string; unitId: string; unit: { propertyId: string } },
});

const show = async (over: Partial<ReturnType<typeof invitation>> = {}) => {
  mocks.find.mockResolvedValue({ ...invitation(), ...over });
  return render(
    <ToastProvider>
      {await InvitationPage({ params: Promise.resolve({ id: 'invitation' }) })}
    </ToastProvider>,
  );
};
const button = (name: string) => screen.queryByRole<HTMLButtonElement>('button', { name });
const link = () => screen.queryByLabelText<HTMLInputElement>('Private application link')?.value;
/** What is said before the invitation is taken back. */
const warned = async (name: string) => {
  await userEvent.click(button(`More about ${name}`)!);
  await userEvent.click(button('Withdraw invitation')!);
  const dialog = screen.getByRole('dialog', { name: `Withdraw ${name}’s invitation?` });
  return dialog.querySelector('.dialog-description')!.textContent;
};
const NO_MAIL = 'Email isn’t set up. Copy the link instead.';

beforeEach(() => {
  vi.stubEnv('APPLICATIONS_INVITATION_SECRET', 'a secret of at least 32 characters');
  vi.stubEnv('APPLICATIONS_PUBLIC_ORIGIN', 'http://localhost:3000');
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  browserParts();
  mocks.mode.mockResolvedValue('sandbox');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

describe('the page of an invitation', () => {
  it('has the link and the email, and is about one of theirs', async () => {
    await show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Elena Vargas');
    expect(screen.getByText('elena@example.test · Maple Court · Unit 1A')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Awaiting applicant' })).toBeTruthy();
    expect(screen.getByText('Not sent yet')).toBeTruthy();
    expect(link()).toMatch(/^http:\/\/localhost:3000\/apply\/[\w-]{43}$/);
    expect(screen.getByText('To: elena@example.test')).toBeTruthy();
    expect(button('Send email')).toBeTruthy();
    expect(screen.queryByText(NO_MAIL)).toBeNull();
    expect(screen.queryByText('Emails')).toBeNull();
    expect(mocks.find.mock.lastCall![0].where).toEqual({ id: 'invitation', organizationId: 'org' });
    expect(await warned('Elena Vargas')).toBe('Their link stops working.');
  });

  it('calls them what they call themselves, and says what they would lose', async () => {
    await show({ draftName: 'Elena Vargas-Ruiz', draftSavedAt: at(-2) });
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Elena Vargas-Ruiz');
    expect(screen.getByRole('heading', { name: 'Draft saved' })).toBeTruthy();
    expect(await warned('Elena Vargas-Ruiz')).toBe(
      'Their link stops working. What they have filled in is deleted.',
    );
  });

  it('says that the link has run out', async () => {
    await show({ expiresAt: at(-1) });
    expect(screen.getByRole('heading', { name: 'Expired' })).toBeTruthy();
    expect([link(), button('Send email')]).toEqual([undefined, null]);
    expect(button('Renew link')).toBeTruthy();
    expect(await warned('Elena Vargas')).toBe('Their link doesn’t work any more.');
  });

  it('is closed for a home that is archived', async () => {
    const { unit } = invitation();
    await show({ unit: { ...unit, property: { ...unit.property, archivedAt: at(-3) } } });
    expect(screen.getByText('This home is archived, so the invitation is closed.')).toBeTruthy();
    expect([link(), button('Send email'), button('Renew link')]).toEqual([undefined, null, null]);
    expect(await warned('Elena Vargas')).toBe('Their link doesn’t work any more.');
  });

  it('leads to the application once they applied, wherever that is now', async () => {
    const application = { id: 'app', unitId: 'e1', unit: { propertyId: 'elm' } };
    await show({ submittedAt: at(-1), application });
    expect(screen.getByText('Application submitted')).toBeTruthy();
    const { href } = screen.getByRole<HTMLAnchorElement>('link', { name: 'Review application' });
    expect(href).toMatch(
      /\/applications\?propertyId=elm&unitId=e1&applicant=app#selected-applicant$/,
    );
    // From now on it is their application that can be put right.
    expect(button('More about Elena Vargas')).toBeNull();
    expect([link(), button('Send email')]).toEqual([undefined, null]);
  });

  it('has a link to copy where no email can go out', async () => {
    mocks.mode.mockResolvedValue('off');
    await show();
    expect(screen.getByText(NO_MAIL)).toBeTruthy();
    expect(button('Send email')).toBeNull();
    expect(button('Copy link')!.disabled).toBe(false);
    cleanup();
    // There is nothing to copy any more.
    await show({ expiresAt: at(-1) });
    expect(screen.queryByText(NO_MAIL)).toBeNull();
  });

  it('tells emails with the present link from those with an old one', async () => {
    const email = (id: string, generation: number, status: string) => ({
      ...{ id, generation, status, createdAt: at(-generation) },
    });
    const { container } = await show({
      generation: 3,
      attempts: [email('c', 3, 'UNCERTAIN'), email('b', 2, 'FAILED'), email('a', 1, 'ACCEPTED')],
    });
    const said = () =>
      [...container.querySelectorAll('details li')].map((row) => [
        row.firstChild!.textContent,
        row.lastChild!.textContent === ' · Old link',
      ]);
    expect(said()).toEqual([
      ['Email unconfirmed', false],
      ['Email failed', true],
      ['Emailed', true],
    ]);
    const status = screen.getByRole('region', { name: 'Awaiting applicant' });
    expect(within(status).getAllByText('Email unconfirmed')).toHaveLength(2);
    expect(button('Send again')).toBeTruthy();
    cleanup();
    // They have a new link, and nobody has sent them that.
    await show({ generation: 2, attempts: [email('a', 1, 'ACCEPTED')] });
    expect(screen.getByText('Not sent yet')).toBeTruthy();
    expect(button('Send email')).toBeTruthy();
    expect(button('Send again')).toBeNull();
  });
});
