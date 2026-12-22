import type { TemplateDefinition, TemplateItem } from '@/lib/lease-create/templates';

const item = (id: string, title: string, body: string, rest: Partial<TemplateItem> = {}) => ({
  id,
  section: 'CLAUSE' as const,
  title,
  body,
  order: 0,
  required: false,
  includeWhen: 'ALWAYS' as const,
  ...rest,
});

/** A few clauses that quote the lease's own values, so tests can see the wording follow them. */
export const smallLease = (items: TemplateItem[] = []): TemplateDefinition => ({
  id: 'small-lease',
  version: 1,
  name: 'Small lease',
  defaultFees: { lateFee: '75', graceDays: 5, moveInFee: '', petDeposit: '' },
  items: [
    item('home', 'Premises', '{{landlord_name}} rents {{property_address}} to {{tenant_names}}.'),
    item('term', 'Term', 'This lease begins on {{start_date}} and ends on {{end_date}}.', {
      includeWhen: 'FIXED_TERM',
    }),
    item(
      'monthly',
      'Term',
      'This lease begins on {{start_date}} and continues from month to month.',
      {
        includeWhen: 'MONTH_TO_MONTH',
      },
    ),
    item('rent', 'Rent', 'Rent is {{monthly_rent}} per month.'),
    item('late-fee', 'Late fee', 'The late fee is {{late_fee}}.', { includeWhen: 'LATE_FEE' }),
    item('deposit', 'Security deposit', 'The security deposit is {{security_deposit}}.', {
      includeWhen: 'SECURITY_DEPOSIT',
    }),
    item('pets', 'Pet deposit', 'The pet deposit is {{pet_deposit}}.', {
      includeWhen: 'PET_DEPOSIT',
    }),
    ...items,
  ].map((entry, order) => ({ ...entry, order })),
});
