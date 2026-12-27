'use client';

import { useState } from 'react';
import { inviteAction, type InviteField } from '@/app/(manager)/leasing/actions';
import { unitName } from '@/lib/properties/format';
import { useEntry } from '../look/useEntry';
import { load } from '../shell/go';
import { Alert, Button, Field, FormRow, Input, Select } from '../ui';
import styles from './invitations.module.css';

type Building = {
  id: string;
  name: string;
  units: { id: string; number: string; isImplicit: boolean }[];
};
type Problems = Partial<Record<InviteField | 'unit', string>>;

/** Asks somebody by email to apply for any of the homes. */
export function InvitePerson({
  buildings,
  building: given,
  unit: asked,
  requestKey,
  unavailable,
  back,
}: {
  buildings: Building[];
  building?: string;
  unit?: string;
  /** A second click sends no second email. */
  requestKey: string;
  /** Why nobody can be invited; empty when they can. */
  unavailable: string;
  back: string;
}) {
  const [building, setBuilding] = useState(given ?? '');
  const [unit, setUnit] = useState(asked ?? '');
  const units = buildings.find(({ id }) => id === building)?.units ?? [];
  const { form, problems, message, pending, save } = useEntry<
    Problems,
    { saved: true; id: string }
  >({
    noun: 'invitation',
    id: null,
    onSave: async (_, data) =>
      unit
        ? inviteAction(unit, requestKey, data)
        : { problems: { unit: building ? 'Choose a home.' : 'Choose a property first.' } },
    // Its link can be copied there.
    onSaved: (_, { id }) => load(`/applications/invitations/${id}`),
  });
  return (
    <form
      ref={form}
      className={`card form ${styles.invite}`}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save(new FormData(event.currentTarget));
      }}
    >
      {unavailable && <Alert tone="warning">{unavailable}</Alert>}
      {message && <Alert tone="error">{message}</Alert>}
      <Field label="Full name" error={problems.name}>
        <Input name="name" autoComplete="off" maxLength={120} required />
      </Field>
      <Field label="Email" error={problems.email}>
        <Input name="email" type="email" autoComplete="off" maxLength={254} required />
      </Field>
      <FormRow>
        <Field label="Property">
          <Select
            value={building}
            onChange={({ target }) => {
              const homes = buildings.find(({ id }) => id === target.value)?.units ?? [];
              setBuilding(target.value);
              setUnit(homes.length === 1 ? homes[0].id : '');
            }}
          >
            <option value="" disabled>
              Choose a property
            </option>
            {buildings.map(({ id, name }) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Home" error={problems.unit}>
          <Select value={unit} onChange={({ target }) => setUnit(target.value)}>
            <option value="" disabled>
              Choose a home
            </option>
            {units.map(({ id, number, isImplicit }) => (
              <option key={id} value={id}>
                {isImplicit ? 'Whole property' : unitName(number)}
              </option>
            ))}
          </Select>
        </Field>
      </FormRow>
      <div className={styles.actions}>
        <a className="btn btn-secondary" href={back}>
          Cancel
        </a>
        <Button type="submit" variant="primary" disabled={pending || Boolean(unavailable)}>
          {pending ? 'Sending…' : 'Send invitation'}
        </Button>
      </div>
    </form>
  );
}
