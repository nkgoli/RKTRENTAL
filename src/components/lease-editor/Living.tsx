'use client';

import { useId, type ReactNode } from 'react';
import look from '@/components/look/look.module.css';
import { cx } from '@/components/ui/cx';
import type { Agreement } from '@/lib/lease-create/agreement';
import { statementsOf } from '@/lib/lease-create/conflicts';
import { leaseLimits } from '@/lib/lease-create/fees';
import { amountText } from '@/lib/lease-create/format';
import {
  addTerm,
  freshTermId,
  removeTerm,
  restoreTerm,
  termSuggestions,
} from '@/lib/lease-create/lease-edits';
import { isSlug } from '@/lib/lease-create/template-edits';
import { conditionReason, type TemplateSection } from '@/lib/lease-create/templates';
import type { WizardDraft } from '@/lib/lease-create/types';
import {
  amountOf,
  typedValue,
  withAmount,
  withLeaseValue,
  withPets,
} from '@/lib/lease-create/value-sources';
import { Chip, Chips, Fold, LimitNote, TextField, Toggle, type PartProps } from './controls';
import type { Change, Wording } from './useWording';
import styles from './editor.module.css';

const UTILITIES = ['Electricity', 'Gas', 'Internet', 'Water', 'Trash'];
/** Who usually pays for what. */
const USUAL = { tenantUtilities: UTILITIES.slice(0, 3), landlordUtilities: UTILITIES.slice(3) };
const PAYERS = [
  ['tenant', 'Tenant'],
  ['landlord', 'Landlord'],
  ['none', 'None'],
] as const;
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
  ...chosen.filter((name) => !has(listed, name.trim())),
];
const has = (list: string[], name: string) =>
  list.some((entry) => entry.toLowerCase() === name.toLowerCase());

/** A value of the home that is typed for this lease, such as which parking spaces. */
const typed = ({ draft, update }: Pick<PartProps, 'draft' | 'update'>, key: string) => ({
  value: typedValue(draft, key),
  onChange: (value: string) => update(withLeaseValue(draft, key, value) ?? {}),
});

type Standard = { on: boolean; set: (on: boolean) => void } | null;
type Given = { draft: WizardDraft; agreement: Agreement | null; change: Change };

/** A clause every lease can have or do without. Null where it doesn't apply to this lease. */
function standard(
  slug: string,
  { draft, agreement, change }: Given,
  section: TemplateSection = 'CLAUSE',
): Standard {
  if (!agreement) return null;
  const term = agreement.terms.find((one) => isSlug(one.id, slug));
  if (term && conditionReason(term.includeWhen, agreement.context) === null) return null;
  const ready = term
    ? undefined
    : termSuggestions(draft, agreement, section).find((one) => isSlug(one.id, slug));
  if (!term && !ready) return null;
  return {
    on: Boolean(term?.included),
    set: (on) =>
      change((current) => {
        if (term) return on ? restoreTerm(current, term.id) : removeTerm(current, term.id);
        return on && ready
          ? addTerm(current, { ...ready, id: freshTermId(current, ready.id) })
          : current;
      }),
  };
}

/** A clause that forbids something. Where another one has its own say, there is no yes or no. */
const forbids = (subject: string, slug: string, given: Given): Standard =>
  given.agreement?.terms.some(
    (term) =>
      term.included && !isSlug(term.id, slug) && statementsOf(term.title, term.source).has(subject),
  )
    ? null
    : standard(slug, given);

type HomeProps = PartProps & { agreement: Agreement | null; change: Change };

/** What the tenant may do in the home. */
export function Living({ draft, update, errors, agreement, change }: HomeProps) {
  const id = useId();
  const pets = draft.options.includes('pets-allowed');
  const deposit = pets && draft.petDepositEnabled;
  // The clause forbids it, so allowing it takes the clause out.
  const smokeFree = forbids('Smoking', 'smoke-free', { draft, agreement, change });
  const subletting = forbids('Subletting', 'subletting', { draft, agreement, change });
  return (
    <section className={styles.sec} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Living here</h2>
      <Toggle
        label="Pets"
        on={pets}
        shows="PETS_ALLOWED NO_PETS"
        onChange={(on) => update(withPets(draft, on))}
      />
      {pets && (
        <>
          <div className={look.two}>
            <TextField
              label="Approved pets"
              placeholder="One cat"
              shows="approved_pets"
              {...typed({ draft, update }, 'approved_pets')}
            />
            <TextField
              label="Pet deposit"
              kind="money"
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
          {deposit && (
            <LimitNote
              problem={leaseLimits(draft).find(({ part }) => part === 'deposit')}
              update={update}
            />
          )}
        </>
      )}
      {smokeFree && (
        <Toggle
          label="Smoking"
          on={!smokeFree.on}
          shows="#smoke-free"
          onChange={(on) => smokeFree.set(!on)}
        />
      )}
      {subletting && (
        <Toggle
          label="Subletting"
          on={!subletting.on}
          shows="#subletting"
          onChange={(on) => subletting.set(!on)}
        />
      )}
    </section>
  );
}

const paid = (draft: WizardDraft) =>
  draft.tenantUtilities.length > 0 || draft.landlordUtilities.length > 0;

/** Clauses to switch on, and room for others. */
export function Clauses({
  draft,
  update,
  agreement,
  change,
  wording,
}: Omit<HomeProps, 'errors'> & { wording: Wording }) {
  const id = useId();
  const quiet = standard('quiet-hours', { draft, agreement, change }, 'RULE');
  const insurance = standard('insurance', { draft, agreement, change });
  return (
    <section className={styles.sec} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`}>Clauses</h2>
      <div className={look.chips}>
        <Chip
          on={draft.assignedParking}
          shows="ASSIGNED_PARKING"
          onClick={() => update({ assignedParking: !draft.assignedParking })}
        >
          Parking
        </Chip>
        <Chip
          on={paid(draft)}
          shows="TENANT_UTILITIES LANDLORD_UTILITIES"
          onClick={() =>
            update(paid(draft) ? { tenantUtilities: [], landlordUtilities: [] } : USUAL)
          }
        >
          Utilities
        </Chip>
        {quiet && (
          <Chip on={quiet.on} shows="#quiet-hours" onClick={() => quiet.set(!quiet.on)}>
            Quiet hours
          </Chip>
        )}
        {insurance && (
          <Chip on={insurance.on} shows="#insurance" onClick={() => insurance.set(!insurance.on)}>
            Insurance
          </Chip>
        )}
        {agreement && (
          <>
            <Chip onClick={() => wording.add('CLAUSE')}>Your own</Chip>
            <Chip
              onClick={(event) =>
                wording.pick({ kind: 'clause', section: null, anchor: event.currentTarget })
              }
            >
              More
            </Chip>
          </>
        )}
      </div>
      {draft.assignedParking && (
        <TextField
          label="Spaces"
          placeholder="14 and 15"
          shows="parking_spaces"
          {...typed({ draft, update }, 'parking_spaces')}
        />
      )}
    </section>
  );
}

/** One payer for each. */
export function Utilities({ draft, update }: Omit<PartProps, 'errors'>) {
  const id = useId();
  if (!paid(draft)) return null;
  const { tenantUtilities, landlordUtilities } = draft;
  const names = withOwn(UTILITIES, [...tenantUtilities, ...landlordUtilities]);
  const payerOf = (name: string) =>
    has(tenantUtilities, name) ? 'tenant' : has(landlordUtilities, name) ? 'landlord' : 'none';
  const count = (list: string[], who: string) => (list.length ? [`${who} ${list.length}`] : []);
  return (
    <Fold
      name="Utilities"
      says={[...count(tenantUtilities, 'Tenant'), ...count(landlordUtilities, 'Landlord')].join(
        ', ',
      )}
    >
      <div className={styles.payers} data-shows="tenant_paid_utilities landlord_paid_utilities">
        {names.map((name) => (
          <div key={name} className={styles.payer} role="radiogroup" aria-label={name}>
            <span>{name}</span>
            <div className={cx(look.seg, look.thirds)}>
              {PAYERS.map(([payer, label]) => (
                <label key={payer}>
                  <input
                    type="radio"
                    name={`${id}-${name}`}
                    checked={payerOf(name) === payer}
                    onChange={() => {
                      const paidBy = (party: string) =>
                        names.filter(
                          (entry) => (entry === name ? payer : payerOf(entry)) === party,
                        );
                      update({
                        tenantUtilities: paidBy('tenant'),
                        landlordUtilities: paidBy('landlord'),
                      });
                    }}
                  />
                  {label}
                </label>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Fold>
  );
}

/** What comes with the home. */
export function Home({ draft, update }: Omit<PartProps, 'errors'>) {
  const id = useId();
  const appliances = withOwn(APPLIANCES, draft.appliances);
  const chosen = appliances.filter((name) => has(draft.appliances, name));
  const features = FEATURES.filter(([key]) => draft[key]).map(([, label]) => label);
  return (
    <Fold name="Home" says={[...chosen, ...features].join(', ')}>
      <div className={styles.set}>
        <span id={`${id}-appliances`}>Appliances</span>
        <Chips
          label="Appliances"
          options={appliances}
          value={chosen}
          shows="APPLIANCES appliances"
          onChange={(next) => update({ appliances: next })}
        />
      </div>
      <div className={styles.set}>
        <span>Also there</span>
        <Chips
          label="Also there"
          options={FEATURES.map(([, label]) => label)}
          value={features}
          shows="BALCONY_PATIO SHARED_LAUNDRY FLOOD_ZONE"
          onChange={(next) =>
            update(Object.fromEntries(FEATURES.map(([key, label]) => [key, next.includes(label)])))
          }
        />
      </div>
    </Fold>
  );
}

/** Who rents it out, as the lease names them. */
export function Landlord({
  draft,
  update,
  errors,
  children,
}: PartProps & {
  /** The way to an owner, while the property has none. */
  children?: ReactNode;
}) {
  return (
    <Fold name="Landlord" says={draft.lessorName}>
      {children && (
        <div className={styles.ownerless}>
          <span>No owner on this property</span>
          {children}
        </div>
      )}
      <TextField
        label="Name"
        value={draft.lessorName}
        error={errors.lessorName}
        shows="landlord_name owner_agent_name"
        onChange={(lessorName) => update({ lessorName })}
      />
      <TextField
        label="Address"
        value={draft.lessorAddress}
        error={errors.lessorAddress}
        shows="landlord_address owner_agent_address lessor_notice_address"
        onChange={(lessorAddress) => update({ lessorAddress })}
      />
      <TextField
        label="Phone"
        type="tel"
        value={draft.lessorPhone}
        shows="landlord_phone emergency_phone"
        onChange={(lessorPhone) => update({ lessorPhone })}
      />
      <TextField
        label="Email"
        type="email"
        value={draft.lessorEmail}
        error={errors.lessorEmail}
        shows="landlord_email"
        onChange={(lessorEmail) => update({ lessorEmail })}
      />
    </Fold>
  );
}
