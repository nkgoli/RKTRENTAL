// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent, within, waitFor } from '@testing-library/react';
import ApplicationsPage from '@/app/(manager)/applications/page';
import { ApplicationsPanel } from '@/components/workspace/panels/leasing/ApplicationsPanel';
import { ReviewDecisionForm } from '@/app/(manager)/applications/ReviewForms';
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
  },
}));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => ({ organizationId: 'org', role: 'MANAGER' }),
}));
vi.mock('@/lib/integrations/service', () => ({ loadIntegrations: mocks.integrations }));
vi.mock('@/components/workspace/ScopeLine', () => ({ ScopeLine: () => null }));
vi.mock('@/components/shell/PageHeader', () => ({ PageHeader: () => null }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock('@/app/(manager)/applications/actions', () => ({
  recordDecision: vi.fn(),
  requestScreening: vi.fn(),
}));
vi.mock('@/app/(manager)/leasing/actions', () => ({ saveReportAction: vi.fn() }));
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
  mocks.rules.mockResolvedValue({ minIncomeTimes: '3.0', minCreditScore: 700 });
  mocks.integrations.mockResolvedValue({
    settings: {
      screening: { defaultPackage: 'smartmove-plus', applicantConsent: 'required-before-report' },
    },
  });
});
afterEach(cleanup);

describe('light application review preserves eligibility and context', () => {
  it('offers promotion for already-approved applications and no unapproved applications', async () => {
    mocks.findMany.mockResolvedValue([
      { ...application(), status: 'APPROVED', consents: [], reports: [], promotedTenantId: null },
    ]);
    render(await ApplicationsPage({ searchParams: Promise.resolve({ applicant: 'app' }) }));
    expect(screen.getByRole('button', { name: 'Promote to tenant' })).toBeTruthy();
    expect(screen.queryByRole('link', { name: 'Create lease' })).toBeNull();
    cleanup();
    mocks.findMany.mockResolvedValue([{ ...application(), status: 'DECLINED' }]);
    render(await ApplicationsPage({ searchParams: Promise.resolve({ applicant: 'app' }) }));
    expect(screen.queryByRole('button', { name: 'Promote to tenant' })).toBeNull();
  });
  it('requires a written reason and confirmation before recording a decline', async () => {
    const action = vi.fn().mockResolvedValue(undefined);
    render(
      <ReviewDecisionForm
        action={action}
        applicationId="app"
        propertyId="property"
        unitId="unit"
      />,
    );
    expect((screen.getByRole('button', { name: 'Decline' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
    fireEvent.change(screen.getByLabelText('Decision reason'), {
      target: { value: 'credit-below-criteria' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    expect(action).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: 'Decline this application?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Decline application' }));
    await waitFor(() => expect(action).toHaveBeenCalledOnce());
    const data = action.mock.calls[0][0] as FormData;
    expect(data.get('decision')).toBe('DECLINED');
    expect(data.get('reason')).toBe('credit-below-criteria');
    expect(data.get('unitId')).toBe('unit');
  });
  it.each(['consent', 'report', 'status'])(
    'blocks decisions when %s is unavailable',
    async (gate) => {
      const app = application();
      if (gate === 'consent') app.consents = [];
      if (gate === 'report') app.reports[0].status = 'failed';
      if (gate === 'status') app.status = 'SCREENING';
      mocks.findMany.mockResolvedValue([app]);
      render(await ApplicationsPage({ searchParams: Promise.resolve({ applicant: 'app' }) }));
      expect(screen.queryByLabelText('Decision reason')).toBeNull();
      expect((screen.getByRole('button', { name: 'Approve' }) as HTMLButtonElement).disabled).toBe(
        true,
      );
      expect((screen.getByRole('button', { name: 'Decline' }) as HTMLButtonElement).disabled).toBe(
        true,
      );
      if (gate === 'consent')
        expect(
          (screen.getByRole('button', { name: 'Run screening again' }) as HTMLButtonElement)
            .disabled,
        ).toBe(true);
    },
  );

  it('summarizes undecided applications only, from consent and report state', async () => {
    mocks.findMany.mockResolvedValue([
      application(),
      { ...application(), id: 'new', status: 'SUBMITTED', consents: [], reports: [] },
      { ...application(), id: 'done', status: 'APPROVED', promotedTenantId: null },
    ]);
    render(await ApplicationsPage({ searchParams: Promise.resolve({}) }));
    const band = screen.getByRole('region', { name: 'Applications at a glance' });
    expect(within(band).getByText('2 to review')).toBeTruthy();
    expect(
      within(band).getByText(line('1 ready for decision · 0 in screening · 1 awaiting consent')),
    ).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Invitations · none open' })).toBeTruthy();
  });

  it('retains filters on selection and only scope on action hidden fields', async () => {
    mocks.findMany.mockResolvedValue([application()]);
    const { container } = render(
      await ApplicationsPage({
        searchParams: Promise.resolve({
          q: 'Nina',
          status: 'REVIEW',
          propertyId: 'property',
          unitId: 'unit',
        }),
      }),
    );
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
    expect(screen.getByLabelText('Decision reason')).toBeTruthy();
  });
});

describe('property applicants', () => {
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
