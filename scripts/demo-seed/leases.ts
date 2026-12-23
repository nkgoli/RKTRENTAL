import { dateInput } from '../../src/lib/leases/core';
import { homeFields, settle } from '../../src/lib/lease-create/draft-model';
import { startingFees } from '../../src/lib/lease-create/fees';
import type { TemplateDefinition } from '../../src/lib/lease-create/templates';
import { emptyDraft, type WizardDraft } from '../../src/lib/lease-create/types';
import type { DemoProperty, PlannedLease, PlannedUnit } from './plan';

/** The company that owns the demo homes, and so signs their leases. */
export const LANDLORD = {
  lessorName: 'Demo Holdings LLC',
  lessorAddress: '500 Congress Ave, Suite 300, Austin TX 78701',
  lessorPhone: '(512) 555-0100',
  lessorEmail: 'owner@example.com',
};

/** What the landlord already holds when a lease is renewed, in cents. */
export type Held = { depositCents: number; petDepositCents: number };

const dollars = (cents: number) => (cents / 100).toFixed(2).replace(/\.00$/, '');

/** A lease as the lease builder writes one, with nothing left blank. */
export function demoDraft({ lease, unit, property, tenantName, template, held }: {
  lease: PlannedLease; unit: PlannedUnit; property: DemoProperty; tenantName: string;
  template: TemplateDefinition; held?: Held;
}): WizardDraft {
  const rent = dollars(lease.rentCents);
  const pets = held ? held.petDepositCents > 0 : unit.index % 7 === 0;
  const single = property.type === 'SINGLE_UNIT';
  return settle(emptyDraft({
    ...homeFields({ id: unit.id, number: unit.number, isImplicit: single,
      property: { ...property, city: 'Austin', state: 'TX' } }),
    ...LANDLORD,
    ...startingFees(template, 'TX', rent),
    tenantIds: [lease.tenantId], primaryTenantId: lease.tenantId, tenantNames: tenantName,
    startDate: dateInput(lease.startDate), endOption: 'custom', customEndDate: dateInput(lease.endDate),
    options: ['auto-renew', ...(pets ? ['pets-allowed'] : [])],
    monthlyRent: rent, rentDueDay: 1 + unit.index % 5,
    prorateFirstMonth: false, prorateLastMonth: false,
    deposit: held ? dollars(held.depositCents) : rent,
    lateFeeEnabled: true, lateFee: '75', graceDays: 5,
    moveInFeeEnabled: !held, moveInFee: '150',
    petDepositEnabled: pets, petDeposit: '250',
    ...(held ? { heldDeposit: dollars(held.depositCents), heldPetDeposit: dollars(held.petDepositCents) } : {}),
    assignedParking: true,
    tenantUtilities: ['Electricity', 'Water'], landlordUtilities: ['Trash'],
    appliances: ['Refrigerator', 'Stove', 'Dishwasher'],
    balconyPatio: single || unit.index % 3 === 0,
    sharedLaundry: property.hasSharedLaundry, floodZone: property.isFloodZone,
    template,
    placeholderValues: {
      parking_spaces: single ? 'the driveway' : `space ${unit.index + 1}`,
      ...(pets ? { approved_pets: 'one dog, up to 40 pounds' } : {}),
    },
  }));
}
