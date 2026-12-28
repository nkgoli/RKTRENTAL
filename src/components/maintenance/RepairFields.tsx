'use client';

import { useId } from 'react';
import { Field, Input, Select } from '@/components/ui';
import { EmailLink } from '@/components/ui/EmailLink';
import type { Resident } from '@/lib/maintenance/reported';
import { findWhere, neighbors, WHOLE, type RepairBuilding } from '@/lib/maintenance/where';
import { callTo } from '@/lib/phone';
import styles from './repair-fields.module.css';

/** The fields that a new repair and one that is put right have in common. */

type Choice<T> = {
  value: T;
  choose: (value: T) => void;
  problem?: string;
};

const option = ({ id, name }: Resident) => (
  <option key={id} value={id}>
    {name}
  </option>
);

/** The home it is in, or a whole building. */
export function LocationField({
  buildings,
  kept,
  value,
  choose,
  problem,
}: Choice<string> & {
  buildings: readonly RepairBuilding[];
  /** Where it is already, which may be put away by now. */
  kept?: { value: string; name: string };
}) {
  const homesOf = ({ homes }: RepairBuilding) =>
    homes.map(({ id, name }) => option({ id: `unit:${id}`, name }));
  return (
    <Field label="Location" error={problem}>
      <Select name="place" required value={value} onChange={(event) => choose(event.target.value)}>
        {!value && (
          <option value="" disabled>
            Choose a home
          </option>
        )}
        {kept && !findWhere(buildings, kept.value) && option({ id: kept.value, name: kept.name })}
        {buildings.map((building) =>
          building.whole ? (
            <optgroup key={building.id} label={building.name}>
              {option({ id: `property:${building.id}`, name: `${building.name} · ${WHOLE}` })}
              {homesOf(building)}
            </optgroup>
          ) : (
            homesOf(building)
          ),
        )}
      </Select>
    </Field>
  );
}

/** Everybody who can have told of a repair there. Whoever it came from stays, also after moving out. */
export function reporters(buildings: readonly RepairBuilding[], place: string, kept?: Resident) {
  const at = findWhere(buildings, place);
  const { here, others } = neighbors(at);
  const isKnown = [...here, ...others].some(({ id }) => id === kept?.id);
  return { here: kept && !isKnown ? [kept, ...here] : here, others, isHome: Boolean(at?.home) };
}
type Reporters = ReturnType<typeof reporters>;

/** Whoever was chosen, as long as they can have told of it. Nobody is the manager. */
export const reporterAmong = ({ here, others }: Reporters, id: string): string =>
  [...here, ...others].some((one) => one.id === id) ? id : '';

export function ReporterField({
  among: { here, others, isHome },
  value,
  choose,
  problem,
}: Choice<string> & { among: Reporters }) {
  return (
    <Field label="Reported by" error={problem}>
      <Select name="tenantId" value={value} onChange={(event) => choose(event.target.value)}>
        <option value="">Manager</option>
        {here.map(option)}
        {isHome && others.length > 0 ? (
          <optgroup label="Neighbors">{others.map(option)}</optgroup>
        ) : (
          others.map(option)
        )}
      </Select>
    </Field>
  );
}

export type RepairVendor = {
  id: string;
  name: string;
  trade: string | null;
  phone: string | null;
  email: string | null;
};

/** Who does it: somebody from the list, or a new name. */
export function VendorField({
  vendors,
  value,
  choose,
  problem,
}: Choice<string> & { vendors: readonly RepairVendor[] }) {
  const names = useId();
  return (
    <Field label="Vendor" error={problem}>
      <Input
        name="vendor"
        list={names}
        autoComplete="off"
        maxLength={80}
        value={value}
        onChange={(event) => choose(event.target.value)}
      />
      <datalist id={names}>
        {vendors.map(({ id, name }) => (
          <option key={id} value={name} />
        ))}
      </datalist>
    </Field>
  );
}

const plain = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** How to reach whoever's name stands there. */
export function VendorContact({
  vendors,
  name,
}: {
  vendors: readonly RepairVendor[];
  name: string;
}) {
  const vendor = vendors.find((one) => plain(one.name) === plain(name));
  if (!vendor || !(vendor.trade || vendor.phone || vendor.email)) return null;
  return (
    <div className={styles.contact}>
      {vendor.trade && <strong>{vendor.trade}</strong>}
      {vendor.phone && <a href={callTo(vendor.phone)}>{vendor.phone}</a>}
      {vendor.email && <EmailLink address={vendor.email} />}
    </div>
  );
}
