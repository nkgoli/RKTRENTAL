// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { emptyDraft } from '@/lib/lease-create/types';
import type { LeaseEditorProps } from '@/components/lease-editor/LeaseEditor';
import { People } from '@/components/lease-editor/People';
import { smallLease } from './small-lease';

const mocks = vi.hoisted(() => ({
  application: vi.fn(),
  applications: vi.fn(),
  options: vi.fn(),
  renewed: vi.fn(),
  draft: vi.fn(),
  openDraft: vi.fn(),
  fresh: vi.fn(),
  renewal: vi.fn(),
  taken: vi.fn(),
  channel: vi.fn(),
  owners: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw Error('NOT_FOUND');
  },
  redirect: vi.fn(),
}));
vi.mock('@/components/lease-editor/LeaseEditor', () => ({ LeaseEditor: () => null }));
vi.mock('@/components/lease-editor/UnitPicker', () => ({ UnitPicker: () => null }));
vi.mock('@/lib/auth/access', () => ({
  requireArea: async () => ({ organizationId: 'org', role: 'MANAGER' }),
}));
vi.mock('@/lib/auth/accounts', () => ({ tenantsWithTakenEmail: mocks.taken }));
vi.mock('@/lib/mail/channel', () => ({ sessionChannel: mocks.channel }));
vi.mock('@/lib/db/client', () => ({
  db: {
    application: { findFirst: mocks.application, findMany: mocks.applications },
    lease: { findFirst: mocks.renewed, findMany: async () => [] },
    user: { findFirst: async () => null, findMany: mocks.owners },
    tenant: {
      findMany: async () => [
        {
          id: 'saved',
          user: { role: 'TENANT', organizationId: 'org', email: 'edited@example.test' },
        },
      ],
    },
    document: { findMany: async () => [] },
    note: {
      count: async ({ where }: { where: { leaseId: string } }) => +(where.leaseId === 'draft'),
    },
  },
}));
vi.mock('@/lib/leases/queries', () => ({ leasesDb: () => ({ formOptions: mocks.options }) }));
vi.mock('@/lib/lease-create/drafts', () => ({
  loadLeaseDraft: mocks.draft,
  findOpenDraft: mocks.openDraft,
}));
vi.mock('@/lib/lease-create/start', () => ({
  newLeaseDraft: mocks.fresh,
  renewalDraft: mocks.renewal,
}));
vi.mock('@/lib/lease-create/template-service', () => ({
  listTemplates: async () => ({ templates: [smallLease()], properties: [] }),
}));
const { default: NewLeasePage } = await import('@/app/(manager)/leases/new/page');
const tenants = [
  { id: 'saved', name: 'Promoted contact', email: 'edited@example.test' },
  { id: 'collision', name: 'Different contact', email: 'original@example.test' },
];
const unit = {
  id: 'unit',
  propertyId: 'property',
  number: '1',
  isImplicit: false,
  status: 'VACANT',
  property: {
    name: 'Home',
    type: 'MULTI_UNIT',
    street: '1 Main',
    city: 'Test',
    state: 'CA',
    postalCode: '00000',
    ownerId: null,
  },
};
const application = (status = 'APPROVED', promotedTenantId: string | null = 'saved') => ({
  id: 'app',
  organizationId: 'org',
  unitId: 'unit',
  applicantName: 'Original Applicant',
  applicantEmail: 'original@example.test',
  status,
  promotedTenantId,
});
async function page(params: Record<string, string | string[]> = {}) {
  const result = await NewLeasePage({
    searchParams: Promise.resolve({ unit: 'unit', fresh: '1', ...params }),
  });
  return result.props as LeaseEditorProps;
}
const people = (props: LeaseEditorProps, onReview = vi.fn()) => {
  const update = vi.fn();
  render(
    <People
      {...props}
      update={update}
      errors={{}}
      applicationsHref={(id) => `/applications${id ? `?applicant=${id}` : ''}`}
      onReview={onReview}
      onNew={vi.fn()}
    />,
  );
  return update;
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.options.mockResolvedValue({ units: [unit], tenants });
  mocks.application.mockResolvedValue(application());
  mocks.applications.mockResolvedValue([application()]);
  mocks.renewed.mockResolvedValue(null);
  mocks.draft.mockResolvedValue(null);
  mocks.openDraft.mockResolvedValue(null);
  mocks.taken.mockResolvedValue(new Set());
  mocks.owners.mockResolvedValue([]);
  mocks.channel.mockResolvedValue({ mode: 'off', reason: 'Email isn’t set up.' });
  mocks.fresh.mockImplementation(
    async (_org, { tenants }: { tenants: { id: string; name: string }[] }) =>
      emptyDraft({
        tenantIds: tenants.map(({ id }) => id),
        primaryTenantId: tenants[0]?.id ?? '',
        tenantNames: tenants.map(({ name }) => name).join(' and '),
      }),
  );
});
afterEach(cleanup);

describe('applicant-derived lease tenant identity', () => {
  it('uses the saved association in general selection after an email collision', async () => {
    const props = await page();
    expect(props.draft.tenantIds).toEqual([]);
    expect(props.applicants?.[0].tenantId).toBe('saved');
    expect(mocks.applications).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: 'org', unitId: 'unit', status: { in: ['APPROVED', 'REVIEW'] } },
        select: expect.objectContaining({ promotedTenantId: true }),
      }),
    );
    const update = people(props);
    fireEvent.click(screen.getByRole('button', { name: 'Original Applicant' }));
    expect(update).toHaveBeenCalledWith({
      tenantIds: ['saved'],
      primaryTenantId: 'saved',
      tenantNames: 'Promoted contact',
    });
  });
  it('uses the saved association for legacy applicant URLs', async () => {
    const props = await page({ applicant: 'app' });
    expect(props.draft.tenantIds).toEqual(['saved']);
    expect(props.draft.primaryTenantId).toBe('saved');
    expect(mocks.application).toHaveBeenCalledWith({ where: { id: 'app', organizationId: 'org' } });
  });
  it('asks which home an applicant gets where the address leaves that open', async () => {
    const at = async (unit?: string) => {
      const query = { fresh: '1', applicant: 'app', tenant: 'saved', from: '2027-02-01', unit };
      return (await NewLeasePage({ searchParams: Promise.resolve(query) })).props;
    };
    expect((await at()).draft.tenantIds).toEqual(['saved']);
    const { units, context } = await at('');
    expect(units.map(({ id }: { id: string }) => id)).toEqual(['unit']);
    expect(context).toMatchObject({ applicant: 'app', tenants: ['saved'], from: '2027-02-01' });
  });
  it.each(['REVIEW', 'DRAFT', 'SUBMITTED', 'SCREENING', 'DECLINED', 'INVITED'])(
    'does not infer promotion for %s applicants',
    async (status) => {
      mocks.application.mockResolvedValue(application(status));
      mocks.applications.mockResolvedValue([application(status)]);
      const props = await page({ applicant: 'app' });
      expect(props.draft.tenantIds).toEqual([]);
      expect(props.applicants?.[0].tenantId).toBeUndefined();
      expect(props.noticeApplicantId).toBe('app');
    },
  );
  it.each([null, 'foreign-tenant', 'missing-tenant'])(
    'does not link approved applicants without an available scoped promotion (%s)',
    async (id) => {
      mocks.application.mockResolvedValue(application('APPROVED', id));
      mocks.applications.mockResolvedValue([application('APPROVED', id)]);
      const props = await page({ applicant: 'app' });
      expect(props.draft.tenantIds).toEqual([]);
      expect(props.applicants?.[0].tenantId).toBeUndefined();
      expect(props.notice).toContain('isn’t a tenant yet');
      const onReview = vi.fn();
      people(props, onReview);
      expect(screen.queryByRole('button', { name: 'Original Applicant' })).toBeNull();
      fireEvent.click(screen.getByRole('link', { name: 'Review application' }));
      expect(onReview).toHaveBeenCalledWith('/applications?applicant=app');
    },
  );
  it('preserves deliberate tenant selection, including an unpromoted same-email applicant', async () => {
    expect((await page({ tenant: 'saved' })).draft.tenantIds).toEqual(['saved']);
    expect((await page({ tenant: 'foreign' })).draft.tenantIds).toEqual([]);
    expect(
      (await page({ tenant: ['collision', 'saved'], from: '2027-02-01' })).draft,
    ).toMatchObject({ tenantIds: ['collision', 'saved'], primaryTenantId: 'collision' });
    expect(mocks.fresh).toHaveBeenLastCalledWith(
      'org',
      expect.objectContaining({ unitId: 'unit', from: '2027-02-01' }),
    );
    mocks.application.mockResolvedValue(application('REVIEW', null));
    expect((await page({ applicant: 'app', tenant: 'collision' })).draft.tenantIds).toEqual([
      'collision',
    ]);
  });
  it('preserves saved draft selections despite applicant and tenant URL hints', async () => {
    mocks.draft.mockResolvedValue({
      leaseId: 'draft',
      unitId: 'unit',
      renewId: null,
      step: 2,
      furthestStep: 4,
      savedAt: '2026-01-01T00:00:00.000Z',
      draft: emptyDraft({ tenantIds: ['collision'], primaryTenantId: 'collision' }),
    });
    const props = await page({ draft: 'draft', applicant: 'app', tenant: 'saved' });
    expect(props.draft.tenantIds).toEqual(['collision']);
    expect(props.draft.primaryTenantId).toBe('collision');
    expect(props.savedAt).toBe('2026-01-01T00:00:00.000Z');
    // Whoever deletes it is told of it.
    expect(props.noteCount).toBe(1);
    expect(mocks.fresh).not.toHaveBeenCalled();
  });
  it('preserves renewal tenants despite applicant and tenant URL hints', async () => {
    mocks.renewed.mockResolvedValue({
      status: 'ACTIVE',
      unitId: 'unit',
      endDate: new Date('2026-12-31'),
    });
    mocks.renewal.mockResolvedValue(
      emptyDraft({ tenantIds: ['collision'], primaryTenantId: 'collision' }),
    );
    const props = await page({ renew: 'renew', applicant: 'app', tenant: 'saved' });
    expect(props.draft.tenantIds).toEqual(['collision']);
    expect(props.draft.primaryTenantId).toBe('collision');
    expect(props.sourceEnd).toBe('2026-12-31');
  });
  it('says what keeps a tenant from signing online', async () => {
    const problems = async () =>
      Object.fromEntries((await page()).tenants.map(({ id, problem }) => [id, problem]));
    expect(await problems()).toEqual({ saved: null, collision: 'No login' });
    // Once emails go out, a login comes with the lease, unless the email is somebody else’s.
    mocks.channel.mockResolvedValue({ mode: 'sandbox' });
    expect(await problems()).toEqual({ saved: null, collision: null });
    mocks.taken.mockResolvedValue(new Set(['collision']));
    expect(await problems()).toEqual({ saved: null, collision: 'Email used by another login' });
  });
  it('brings the owners to choose from only while the property has none', async () => {
    const olive = { id: 'olive', name: 'Olive Tran', email: 'olive@example.test' };
    mocks.owners.mockResolvedValue([olive]);
    expect((await page()).owners).toEqual([olive]);
    mocks.options.mockResolvedValue({
      units: [{ ...unit, property: { ...unit.property, ownerId: 'olive' } }],
      tenants,
    });
    expect((await page()).owners).toEqual([]);
    expect(mocks.owners).toHaveBeenCalledTimes(1);
  });
});
