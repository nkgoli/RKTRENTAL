import type { LeaseEditorProps } from '@/components/lease-editor/LeaseEditor';
import { settle } from '@/lib/lease-create/draft-model';
import { emptyDraft, type WizardDraft } from '@/lib/lease-create/types';
import { smallLease } from '../lease-create/small-lease';

export const tenant = {
  id: 'tenant-synthetic',
  name: 'Synthetic Tenant',
  email: 'tenant@example.test',
  problem: null,
};

/** What the browser has and jsdom does not. */
export const browserParts = () => {
  Element.prototype.scrollIntoView = () => {};
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
};

/** A lease with nothing left to fill in once it has a tenant. */
export const leaseDraft = (patch: Partial<WizardDraft> = {}): WizardDraft =>
  settle(
    emptyDraft({
      unitId: 'unit-synthetic',
      propertyAddress: '1 Synthetic Court, Unit 2, Austin, TX 78701',
      propertyState: 'TX',
      startDate: '2035-01-01',
      monthlyRent: '1600',
      deposit: '1600',
      lessorName: 'Synthetic Rentals',
      lessorAddress: '5 Main Street, Austin, TX 78701',
      lessorEmail: 'owner@example.test',
      tenantUtilities: ['Electricity'],
      template: smallLease(),
      ...patch,
    }),
  );
export const withTenant = {
  tenantIds: [tenant.id],
  primaryTenantId: tenant.id,
  tenantNames: tenant.name,
};

export const editorProps = (overrides: Partial<LeaseEditorProps> = {}): LeaseEditorProps => ({
  place: 'Synthetic Court 2',
  placeLabel: 'Synthetic Court · Unit 2',
  property: { id: 'property-synthetic', name: 'Synthetic Court' },
  owner: { name: 'Synthetic Owner', email: 'owner@example.test', role: 'OWNER' },
  tenants: [tenant],
  templates: [smallLease()],
  leaseId: 'draft-synthetic',
  renewId: null,
  draft: leaseDraft(),
  savedAt: '2034-12-01T00:00:00.000Z',
  sent: false,
  files: [],
  today: '2034-12-01',
  exitHref: '/leasing?home=unit-synthetic',
  ...overrides,
});
export const savedAgain = {
  ok: true as const,
  leaseId: 'draft-synthetic',
  savedAt: '2034-12-01T00:01:00.000Z',
};
