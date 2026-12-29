// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ApplicationsPage from '@/app/(manager)/applications/page';
import { ToastProvider } from '@/components/ui';
import { ApplicationsPanel } from '@/components/workspace/panels/leasing/ApplicationsPanel';
import type { Letter } from '@/lib/screening/letter';
import { line } from '../../support/line';

const mocks = vi.hoisted(() => ({
  findMany: vi.fn(),
  count: vi.fn(),
  groupBy: vi.fn(),
  findFirst: vi.fn(),
  connections: vi.fn(),
  integrations: vi.fn(),
  invitations: vi.fn(),
  invitationCount: vi.fn(),
  rules: vi.fn(),
  mail: vi.fn(),
  header: vi.fn(),
}));
vi.mock('@/lib/db/client', () => ({
  db: {
    application: {
      findMany: mocks.findMany,
      count: mocks.count,
      groupBy: mocks.groupBy,
      findFirst: mocks.findFirst,
    },
    providerConnection: { findMany: mocks.connections },
    applicationInvitation: { findMany: mocks.invitations, count: mocks.invitationCount },
    organization: { findUniqueOrThrow: mocks.rules },
    emailDelivery: { findMany: mocks.mail },
  },
}));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => ({ organizationId: 'org', role: 'MANAGER' }),
}));
vi.mock('@/lib/integrations/service', () => ({ loadIntegrations: mocks.integrations }));
vi.mock('@/components/workspace/ScopeLine', () => ({ ScopeLine: () => null }));
vi.mock('@/components/shell/PageHeader', () => ({
  PageHeader: (props: object) => {
    mocks.header(props);
    return null;
  },
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: vi.fn() }),
  usePathname: () => '/applications',
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock('@/app/(manager)/applications/actions', () => ({
  approveApplicant: vi.fn(),
  requestScreening: vi.fn(),
}));
vi.mock('@/app/(manager)/leasing/actions', () => ({
  saveReportAction: vi.fn(),
  declineFormAction: vi.fn(),
  declineAction: vi.fn(),
  sendLetterAction: vi.fn(),
  chooseAction: vi.fn(),
  withdrawAction: vi.fn(),
  reopenAction: vi.fn(),
  removeReportAction: vi.fn(),
  homesToLetAction: vi.fn(),
  saveApplicationAction: vi.fn(),
  loadApplicationRemovalAction: vi.fn(),
  deleteApplicationAction: vi.fn(),
}));
vi.mock('@/components/workspace/panels/leasing/actions', () => ({
  saveApplicationSettingsAction: vi.fn(),
}));

const application = () => ({
  id: 'app',
  applicantName: 'Nina Park',
  applicantEmail: 'nina@example.com',
  unitId: 'unit',
  status: 'REVIEW',
  appliedAt: new Date(),
  unit: {
    id: 'unit',
    propertyId: 'property',
    number: '3A',
    isImplicit: false,
    property: { name: 'Maple Court' },
  },
  consents: [
    {
      provider: 'mock',
      consentedAt: new Date(Date.now() - 1000),
      revokedAt: null,
      consentVersion: '2026',
    },
  ],
  reports: [
    {
      provider: 'mock',
      status: 'complete',
      createdAt: new Date(),
      completedAt: new Date(),
      summary: { creditScore: 685, background: 'clear', eviction: 'clear' },
    },
  ],
});

beforeEach(() => {
  vi.clearAllMocks();
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
  window.matchMedia = vi
    .fn()
    .mockReturnValue({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() });
  mocks.count.mockResolvedValue(1);
  mocks.groupBy.mockResolvedValue([]);
  mocks.connections.mockResolvedValue([]);
  mocks.invitations.mockResolvedValue([]);
  mocks.invitationCount.mockResolvedValue(0);
  mocks.findFirst.mockResolvedValue(null);
  mocks.mail.mockResolvedValue([]);
  mocks.rules.mockResolvedValue({ minIncomeTimes: '3.0', minCreditScore: 700 });
  mocks.integrations.mockResolvedValue({
    settings: {
      screening: { defaultPackage: 'smartmove-plus', applicantConsent: 'required-before-report' },
    },
  });
});
afterEach(cleanup);

/** The page as somebody with this address sees it. */
const show = async (search: Record<string, string> = {}) =>
  render(
    <ToastProvider>
      {await ApplicationsPage({ searchParams: Promise.resolve(search) })}
    </ToastProvider>,
  );
const button = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name });

describe('light application review preserves eligibility and context', () => {
  it('offers promotion for already-approved applications and no unapproved applications', async () => {
    mocks.findMany.mockResolvedValue([
      { ...application(), status: 'APPROVED', consents: [], reports: [], promotedTenantId: null },
    ]);
    await show({ applicant: 'app' });
    expect(screen.getByRole('button', { name: 'Promote to tenant' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Create lease' })).toBeNull();
    // Nobody is declined after a yes, or told about an email that was never written.
    expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull();
    expect(mocks.mail).not.toHaveBeenCalled();
    cleanup();
    mocks.findMany.mockResolvedValue([{ ...application(), status: 'DECLINED' }]);
    await show({ applicant: 'app' });
    expect(screen.queryByRole('button', { name: 'Promote to tenant' })).toBeNull();
  });

  it('says when and why somebody was declined, with the letter they got', async () => {
    const letter: Letter = {
      ...{ to: 'Nina Park', home: 'Maple Court · Unit 3A', state: 'TX', from: 'Harbor Homes' },
      ...{ reasons: ['income', 'other'], other: 'A shorter lease', company: null, score: null },
      short: { incomeTimes: 3, credit: null },
    };
    const declined = {
      ...{ ...application(), status: 'DECLINED', declineLetter: letter },
      ...{ decidedAt: new Date('2026-12-20T10:00:00.000Z'), decisionReason: 'income, other' },
    };
    mocks.findMany.mockResolvedValue([declined]);
    mocks.mail.mockResolvedValue([
      {
        ...{ id: 'm1', status: 'RECORDED', sentAt: new Date(), errorCode: null },
        recipient: 'nina@example.com',
      },
    ]);
    await show({ applicant: 'app' });
    expect(screen.getByRole('heading', { name: 'Declined Dec 20, 2026' })).toBeTruthy();
    expect(screen.getByText('Income, A shorter lease')).toBeTruthy();
    expect(button('Letter')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View email to Nina Park' })).toBeTruthy();
    expect(mocks.mail.mock.lastCall![0].where).toMatchObject({
      ...{ organizationId: 'org', eventKey: 'decline:app' },
    });
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Decline' })).toBeNull();
    cleanup();

    // From before there were letters.
    mocks.findMany.mockResolvedValue([
      { ...declined, declineLetter: null, decisionReason: 'background-review' },
    ]);
    await show({ applicant: 'app' });
    expect(screen.getByText('Background')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Letter' })).toBeNull();
  });

  it('shows somebody from paper, who can’t be emailed or screened', async () => {
    mocks.findMany.mockResolvedValue([
      {
        ...{ ...application(), status: 'SUBMITTED', consents: [], reports: [] },
        ...{ applicantEmail: null, note: 'Has a cat' },
      },
    ]);
    const { container } = await show({ applicant: 'app' });
    expect(screen.getByText('Has a cat')).toBeTruthy();
    expect(screen.getByText('No email address.').id).toBe('screening-help');
    expect(button('Run screening').disabled).toBe(true);
    expect(button('Run screening').getAttribute('aria-describedby')).toBe('screening-help');
    expect(container.querySelector('a[href^="mailto:"]')).toBeNull();
    expect(button('Add report').disabled).toBe(false);
    expect(button('More about Nina Park')).toBeTruthy();
  });

  it('has a way to write one down that came on paper', async () => {
    mocks.findMany.mockResolvedValue([]);
    await show();
    const { actions } = mocks.header.mock.lastCall![0];
    expect(actions).toContainEqual({ label: 'Add application', href: '#add-application' });
  });

  it('finds those who have withdrawn', async () => {
    mocks.findMany.mockResolvedValue([]);
    await show({ status: 'WITHDRAWN' });
    const filter = screen.getByLabelText<HTMLSelectElement>('Filter by status');
    expect(filter.selectedOptions[0].textContent).toBe('Withdrawn');
    expect(mocks.findMany.mock.calls[0][0].where).toMatchObject({ status: 'WITHDRAWN' });
  });

  /** What is said before something is done about them. */
  const asked = async (entry: string) => {
    await userEvent.click(button('More about Nina Park'));
    await userEvent.click(button(entry));
    return screen.getByRole('dialog').querySelector('.dialog-description')!.textContent;
  };

  it('says what somebody knows who was declined, before that is taken back', async () => {
    mocks.findMany.mockResolvedValue([{ ...application(), status: 'DECLINED' }]);
    await show({ applicant: 'app' });
    expect(await asked('Reopen')).toBe('They get no email.');
    cleanup();
    const letter: Letter = {
      ...{ to: 'Nina Park', home: 'Maple Court · Unit 3A', state: 'TX', from: 'Harbor Homes' },
      ...{ reasons: ['income'], other: '', company: null, score: null },
      short: { incomeTimes: 3, credit: null },
    };
    mocks.findMany.mockResolvedValue([
      { ...application(), status: 'DECLINED', declineLetter: letter },
    ]);
    mocks.mail.mockResolvedValue([
      {
        ...{ id: 'm1', status: 'ACCEPTED', sentAt: new Date(), errorCode: null },
        recipient: 'nina@example.com',
      },
    ]);
    await show({ applicant: 'app' });
    expect(await asked('Reopen')).toBe('They were emailed that they were declined. Let them know.');
  });

  it('says what stays of somebody who is a tenant already', async () => {
    const approved = { ...application(), status: 'APPROVED', promotedTenantId: null };
    mocks.findMany.mockResolvedValue([approved]);
    await show({ applicant: 'app' });
    expect(await asked('Undo approval')).toBe('They get no email.');
    cleanup();
    mocks.findMany.mockResolvedValue([{ ...approved, promotedTenantId: 'nina' }]);
    await show({ applicant: 'app' });
    expect(await asked('Undo approval')).toBe('They get no email. Nina Park stays in Tenants.');
  });

  it('asks nothing more of somebody who has withdrawn', async () => {
    const decidedAt = new Date('2026-12-20T10:00:00.000Z');
    mocks.findMany.mockResolvedValue([{ ...application(), status: 'WITHDRAWN', decidedAt }]);
    const { container } = await show({ applicant: 'app' });
    expect(screen.getByRole('heading', { name: 'Withdrawn Dec 20, 2026' })).toBeTruthy();
    for (const name of ['Approve', 'Decline', 'Add report', 'Run screening again', 'Letter'])
      expect(screen.queryByRole('button', { name })).toBeNull();
    // No steps are left to go.
    expect(container.textContent).not.toContain('Promote');
    expect(
      within(screen.getByRole('region', { name: 'Applications at a glance' })).getByText(
        '0 to review',
      ),
    ).toBeTruthy();
    expect(mocks.mail).not.toHaveBeenCalled();
  });

  it('opens a report from outside the app to put it right, but not one of a provider', async () => {
    const made = (provider: string) => {
      const app = application();
      Object.assign(app.reports[0], { provider, completedAt: new Date('2026-12-20T12:00:00Z') });
      return app;
    };
    mocks.findMany.mockResolvedValue([made('outside')]);
    await show({ applicant: 'app' });
    expect(button('Edit report')).toBeTruthy();
    cleanup();
    mocks.findMany.mockResolvedValue([made('mock')]);
    await show({ applicant: 'app' });
    expect(button('Add report')).toBeTruthy();
  });

  it('says what was done, in its own words', async () => {
    mocks.findMany.mockResolvedValue([application()]);
    for (const [notice, words] of [
      ['added', 'Application added.'],
      ['removed', 'Report removed.'],
      ['undone', 'Approval undone.'],
    ]) {
      await show({ notice });
      expect(screen.getByText(words)).toBeTruthy();
      cleanup();
    }
    await show({ notice: 'constructor' });
    expect(document.querySelector('.toast')).toBeNull();
  });

  it.each(['consent', 'report', 'status'])(
    'approves nobody while %s is missing, but can decline them',
    async (gate) => {
      const app = application();
      if (gate === 'consent') app.consents = [];
      if (gate === 'report') app.reports[0].status = 'failed';
      if (gate === 'status') app.status = 'SCREENING';
      mocks.findMany.mockResolvedValue([app]);
      await show({ applicant: 'app' });
      expect(
        screen.getByText('Approving needs a complete report and current consent.'),
      ).toBeTruthy();
      expect(button('Approve').disabled).toBe(true);
      expect(button('Decline').disabled).toBe(false);
      if (gate === 'consent') expect(button('Run screening again').disabled).toBe(true);
    },
  );

  it('approves whoever has a report and has agreed to it', async () => {
    mocks.findMany.mockResolvedValue([application()]);
    await show({ applicant: 'app' });
    expect(screen.queryByText(/^Approving needs/)).toBeNull();
    expect(button('Approve').disabled).toBe(false);
    expect(button('Decline').disabled).toBe(false);
  });

  it('summarizes undecided applications only, from consent and report state', async () => {
    mocks.findMany.mockResolvedValue([
      application(),
      { ...application(), id: 'new', status: 'SUBMITTED', consents: [], reports: [] },
      { ...application(), id: 'done', status: 'APPROVED', promotedTenantId: null },
    ]);
    await show();
    const band = screen.getByRole('region', { name: 'Applications at a glance' });
    expect(within(band).getByText('2 to review')).toBeTruthy();
    expect(
      within(band).getByText(line('1 ready for decision · 0 in screening · 1 awaiting consent')),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Invitations · none open' })).toBeTruthy();
  });

  it('retains filters on selection and only scope on action hidden fields', async () => {
    mocks.findMany.mockResolvedValue([application()]);
    const { container } = await show({
      ...{ q: 'Nina', status: 'REVIEW', propertyId: 'property', unitId: 'unit' },
    });
    // The selected applicant row (status filter tabs mark their own link with aria-current="page").
    const selection = container.querySelector('a[aria-current="true"]')!;
    expect(selection.getAttribute('href')).toContain(
      'q=Nina&status=REVIEW&propertyId=property&unitId=unit&applicant=app',
    );
    expect(container.querySelector('input[name="applicationId"]')?.getAttribute('value')).toBe(
      'app',
    );
    expect(
      container.querySelector('input[name="unitId"][type="hidden"]')?.getAttribute('value'),
    ).toBe('unit');
    expect(button('Approve').form!.contains(button('Decline'))).toBe(true);
  });
});

describe('property applicants', () => {
  it('shows somebody from paper by their name alone', async () => {
    mocks.findMany.mockResolvedValue([{ ...application(), applicantEmail: null }]);
    render(await ApplicationsPanel({ organizationId: 'org', scope: { propertyId: 'property' } }));
    const link = screen.getByRole('link', { name: 'Nina Park' });
    expect(link.title).toMatch(/^applied /);
    expect(link.querySelector('small')).toBeNull();
  });

  it('shows archived-only recovery and keeps unit context on the toggle', async () => {
    mocks.findMany.mockResolvedValue([
      {
        ...application(),
        applicationGroupId: 'archived',
        applicationGroup: { status: 'DECLINED', archivedAt: new Date() },
      },
    ]);
    render(
      await ApplicationsPanel({
        organizationId: 'org',
        scope: { propertyId: 'property', unitId: 'unit' },
        hideArchived: true,
      }),
    );
    expect(screen.getByText('Nothing active')).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Show archived' }).getAttribute('href')).toBe(
      '/properties/property/applications?unit=unit',
    );
  });

  it('paginates households rather than applicants and retains archive filtering', async () => {
    mocks.findMany.mockResolvedValue(
      Array.from({ length: 25 }, (_, index) => ({
        ...application(),
        id: `app-${index}`,
        applicationGroupId: `household-${index}`,
        applicationGroup: { status: 'REVIEW', archivedAt: null },
      })),
    );
    const { container } = render(
      await ApplicationsPanel({
        organizationId: 'org',
        scope: { propertyId: 'property', unitId: 'unit' },
        hideArchived: true,
        page: '2',
      }),
    );
    expect(container.querySelectorAll('[data-application-group]').length).toBe(5);
    expect(screen.getByRole('link', { name: /Prev/ }).getAttribute('href')).toBe(
      '/properties/property/applications?hideArchived=1&unit=unit',
    );
  });

  it('distinguishes households sharing a unit and links to organization screening settings', async () => {
    const app = application();
    mocks.findMany.mockResolvedValue([
      {
        ...app,
        applicationGroupId: 'one',
        applicationGroup: { status: 'REVIEW', archivedAt: null },
      },
      {
        ...app,
        id: 'other',
        applicantName: 'Olivia Reed',
        applicationGroupId: 'two',
        applicationGroup: { status: 'APPROVED', archivedAt: null },
        status: 'APPROVED',
      },
    ]);
    const { container } = render(
      await ApplicationsPanel({
        organizationId: 'org',
        scope: { propertyId: 'property', unitId: 'unit' },
      }),
    );
    expect(container.querySelectorAll('[data-application-group]').length).toBe(2);
    expect(
      screen.getByRole('link', { name: /Nina Parknina@example.com/ }).getAttribute('href'),
    ).toBe('/applications?propertyId=property&unitId=unit&applicant=app#selected-applicant');
    expect(
      screen.getAllByRole('heading', { level: 3 }).map((heading) => heading.textContent),
    ).toEqual(['Nina Park · Unit 3A', 'Olivia Reed · Unit 3A']);
    expect(screen.getByRole('link', { name: /Application settings/ }).getAttribute('href')).toBe(
      '/integrations#screening-providers',
    );
  });
});
