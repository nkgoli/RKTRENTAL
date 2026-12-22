'use client';

import type { Hue } from '@/components/art/hues';
import { leaseLimits } from '@/lib/lease-create/fees';
import { amountText } from '@/lib/lease-create/format';
import { amountOf, typedValue, withAmount, withLeaseValue } from '@/lib/lease-create/value-sources';
import { Chips, Choice, LimitNote, TextField, type StepProps } from './controls';
import type { GlyphName } from './icons';
import styles from './lease-builder.module.css';

const UTILITIES = ['Electricity', 'Gas', 'Water', 'Trash', 'Internet'];
const UTILITY_LOOKS: Record<string, [GlyphName, Hue]> = {
  Electricity: ['bolt', 'sun'],
  Gas: ['flame', 'coral'],
  Water: ['drop', 'aqua'],
  Trash: ['trash', 'mint'],
  Internet: ['wifi', 'grape'],
};
const APPLIANCES = [
  'Refrigerator',
  'Stove',
  'Dishwasher',
  'Microwave',
  'Washer',
  'Dryer',
  'Air conditioner',
];
const FEATURES = [
  ['balconyPatio', 'Balcony or patio'],
  ['sharedLaundry', 'Shared laundry'],
  ['floodZone', 'Flood zone'],
] as const;

/** The listed names, and anything else an earlier lease already had. */
const withOwn = (listed: string[], chosen: string[]) => [
  ...listed,
  ...chosen.filter(
    (name) => !listed.some((entry) => entry.toLowerCase() === name.trim().toLowerCase()),
  ),
];
const has = (list: string[], name: string) =>
  list.some((entry) => entry.toLowerCase() === name.toLowerCase());
const PAYERS = [
  ['tenant', 'Tenant'],
  ['landlord', 'Landlord'],
  ['none', 'None'],
] as const;

export function DetailsStep({ draft, update, errors }: StepProps) {
  const pets = draft.options.includes('pets-allowed');
  const { tenantUtilities, landlordUtilities } = draft;
  const typed = (key: string) => ({
    value: typedValue(draft, key),
    onChange: (value: string) => update(withLeaseValue(draft, key, value) ?? {}),
  });
  const utilities = withOwn(UTILITIES, [...tenantUtilities, ...landlordUtilities]);
  const payerOf = (name: string) =>
    has(tenantUtilities, name) ? 'tenant' : has(landlordUtilities, name) ? 'landlord' : 'none';
  const appliances = withOwn(APPLIANCES, draft.appliances);
  return (
    <>
      <Choice
        label="Pets"
        options={[
          ['no', 'Not allowed'],
          ['yes', 'Allowed'],
        ]}
        value={pets ? 'yes' : 'no'}
        shows="PETS_ALLOWED NO_PETS"
        onChange={(choice) => {
          const options = draft.options.filter((option) => option !== 'pets-allowed');
          update(
            choice === 'yes'
              ? {
                  options: [...options, 'pets-allowed'],
                  ...withAmount('petDeposit', draft.petDeposit),
                }
              : { options },
          );
        }}
      />
      {pets && (
        <>
          <div className={styles.row}>
            <TextField
              label="Approved pets"
              placeholder="One cat"
              shows="approved_pets"
              className={styles.wide}
              {...typed('approved_pets')}
            />
            <TextField
              label="Pet deposit"
              money
              placeholder="None"
              value={amountOf(draft, 'petDeposit')}
              error={errors.petDeposit}
              shows="pet_deposit PET_DEPOSIT"
              note={
                Number(draft.heldPetDeposit) > 0
                  ? `${amountText(draft.heldPetDeposit)} already held`
                  : undefined
              }
              onChange={(value) => update(withAmount('petDeposit', value))}
            />
          </div>
          <LimitNote
            problem={
              draft.petDepositEnabled
                ? leaseLimits(draft).find(({ part }) => part === 'deposit')
                : undefined
            }
            update={update}
          />
        </>
      )}
      <Choice
        label="Parking"
        options={[
          ['no', 'None assigned'],
          ['yes', 'Assigned'],
        ]}
        value={draft.assignedParking ? 'yes' : 'no'}
        shows="ASSIGNED_PARKING"
        onChange={(choice) => update({ assignedParking: choice === 'yes' })}
      />
      {draft.assignedParking && (
        <TextField
          label="Spaces"
          placeholder="14 and 15"
          shows="parking_spaces ASSIGNED_PARKING"
          className={styles.half}
          {...typed('parking_spaces')}
        />
      )}

      <section className={styles.utilities}>
        <h3 className={styles.groupTitle}>Utilities</h3>
        {utilities.map((name) => (
          <Choice
            key={name}
            row
            label={name}
            icon={UTILITY_LOOKS[name] ?? ['home', 'blue']}
            options={PAYERS}
            value={payerOf(name)}
            shows="TENANT_UTILITIES LANDLORD_UTILITIES tenant_paid_utilities landlord_paid_utilities"
            onChange={(payer) => {
              const paidBy = (party: string) =>
                utilities.filter((entry) => (entry === name ? payer : payerOf(entry)) === party);
              update({
                tenantUtilities: paidBy('tenant'),
                landlordUtilities: paidBy('landlord'),
              });
            }}
          />
        ))}
      </section>

      <Chips
        label="Appliances"
        options={appliances}
        value={appliances.filter((name) => has(draft.appliances, name))}
        shows="APPLIANCES"
        onChange={(chosen) => update({ appliances: chosen })}
      />
      <Chips
        label="Home"
        options={FEATURES.map(([, label]) => label)}
        value={FEATURES.filter(([key]) => draft[key]).map(([, label]) => label)}
        shows="BALCONY_PATIO SHARED_LAUNDRY FLOOD_ZONE"
        onChange={(chosen) =>
          update(Object.fromEntries(FEATURES.map(([key, label]) => [key, chosen.includes(label)])))
        }
      />
    </>
  );
}
