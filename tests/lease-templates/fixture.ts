import { stateLease } from '@/lib/lease-create/state-leases';
import { finishContent } from '@/lib/lease-create/template-content';
import type { EditableTemplate, TemplateProperty } from '@/lib/lease-create/template-service';
import type { TemplateContent, TemplateItem } from '@/lib/lease-create/templates';

/** Some clauses of the Texas lease, by their short names. Nothing in it disagrees. */
export const content = (
  patch: Partial<TemplateContent> = {},
  clauses = ['rent', 'deposit', 'pets', 'quiet-hours'],
): TemplateContent => {
  const texas = stateLease('TX');
  return finishContent({
    ...texas,
    items: texas.items
      .filter((item) => clauses.includes(item.id))
      .map((item, order) => ({ ...item, order })),
    // These clauses state no fees.
    defaultFees: { ...texas.defaultFees, lateFee: '', returnedPaymentFee: '' },
    ...patch,
  });
};

export const template = (patch: Partial<EditableTemplate> = {}): EditableTemplate => ({
  id: 't1',
  version: 3,
  published: content(),
  content: content(),
  hasDraft: false,
  revision: 7,
  savedAt: '2026-12-01T00:00:00.000Z',
  savedBy: null,
  usageCount: 2,
  ...patch,
});

/** A clause of the landlord's own. */
export const written = (id: string, title: string, body: string): TemplateItem => ({
  id,
  section: 'CLAUSE',
  title,
  body,
  order: 90,
  required: false,
  includeWhen: 'ALWAYS',
});

const property = (
  id: string,
  name: string,
  state: string,
  homes: number,
  patch: Partial<TemplateProperty>,
): TemplateProperty => ({
  id,
  name,
  state,
  homes,
  defaultLeaseTemplateId: null,
  template: null,
  usual: null,
  ...patch,
});
/** Two in Texas and one in California. The first uses the template, the others the standard one. */
export const homes: TemplateProperty[] = [
  property('p1', 'Oak Row', 'TX', 4, {
    defaultLeaseTemplateId: 't1',
    template: { id: 't1', name: 'Texas lease' },
    usual: 't0',
  }),
  property('p2', 'Elm Court', 'TX', 9, { template: { id: 't0', name: 'Standard' }, usual: 't0' }),
  property('p3', 'Bay House', 'CA', 1, { template: { id: 't0', name: 'Standard' }, usual: 't0' }),
];
