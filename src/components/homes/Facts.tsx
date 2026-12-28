'use client';

import type { InputHTMLAttributes } from 'react';
import {
  EMPTY_STATUSES,
  type EmptyStatus,
  type FieldErrors,
  type UnitInput,
} from '@/lib/properties/validation';
import look from '../look/look.module.css';
import { Check, Field, Input, Select } from '../ui';
import styles from './homes.module.css';

const STATUS_NAMES: Record<EmptyStatus, string> = { VACANT: 'Vacant', TURNOVER: 'Turnover' };
/** A ticked box, as it is called wherever a home is described. */
export const BALCONY = 'Balcony or patio';

/** A unit of a building, or a home that is the whole house. */
export const nounOf = ({ number }: Pick<UnitInput, 'number'>) =>
  number === null ? 'home' : 'unit';

/** An amount in dollars as somebody would type it: "1,850" */
const typed = (dollars: number | null) =>
  dollars?.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(dollars) ? 0 : 2,
  });

type Name = 'bedrooms' | 'bathrooms' | 'squareFeet' | 'floor' | 'listedRent' | 'marketRent';

/** What a home is like, to be put right. A lease says the rest of it. */
export function FactFields({
  facts,
  problems,
  first,
}: {
  facts: UnitInput;
  problems: Partial<FieldErrors>;
  /** The field somebody came for. */
  first?: string;
}) {
  /** One with none beside it takes the whole line. */
  const alone = facts.number === null || !facts.status ? styles.whole : undefined;
  const field = (name: Name, label: string, how: InputHTMLAttributes<HTMLInputElement>) => (
    <Field label={label} error={problems[name]}>
      <Input
        name={name}
        autoComplete="off"
        autoFocus={name === first}
        defaultValue={facts[name] ?? ''}
        {...how}
      />
    </Field>
  );
  const count = { type: 'number', min: 0 };
  const rent = (name: 'listedRent' | 'marketRent') => ({
    inputMode: 'decimal' as const,
    defaultValue: typed(facts[name]),
  });
  return (
    <div className={look.two}>
      {facts.number !== null && (
        <Field label="Unit number" error={problems.number} className={alone}>
          <Input
            name="number"
            autoComplete="off"
            autoFocus={first === 'number'}
            defaultValue={facts.number}
            required
          />
        </Field>
      )}
      {facts.status && (
        <Field label="Status" error={problems.status} className={alone}>
          <Select name="status" defaultValue={facts.status}>
            {EMPTY_STATUSES.map((status) => (
              <option key={status} value={status}>
                {STATUS_NAMES[status]}
              </option>
            ))}
          </Select>
        </Field>
      )}
      {field('bedrooms', 'Bedrooms', count)}
      {field('bathrooms', 'Bathrooms', { ...count, step: 0.5 })}
      {field('squareFeet', 'Size (sq ft)', { ...count, min: 1 })}
      {field('floor', 'Floor', count)}
      {field('listedRent', 'Asking rent', rent('listedRent'))}
      {field('marketRent', 'Market rent', rent('marketRent'))}
      <Field label="Amenities" error={problems.amenities} className={styles.whole}>
        <Input
          name="amenities"
          autoComplete="off"
          placeholder="Dishwasher, parking"
          defaultValue={facts.amenities.join(', ')}
        />
      </Field>
      <div className={styles.whole}>
        <Check name="hasBalconyPatio" label={BALCONY} defaultChecked={facts.hasBalconyPatio} />
      </div>
    </div>
  );
}
