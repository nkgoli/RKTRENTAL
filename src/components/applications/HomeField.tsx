'use client';

import { useEffect, useState } from 'react';
import { homesToLetAction } from '@/app/(manager)/leasing/actions';
import { Field, Select } from '@/components/ui';
import type { HomesToLet } from '@/lib/applications/homes';

type Home = { id: string; name: string };

/** The homes to choose from: undefined while they are on their way, null when they didn't come. */
export function useHomesToLet(kept?: string): HomesToLet | null | undefined {
  const [homes, setHomes] = useState<HomesToLet | null | undefined>();
  useEffect(() => {
    let isOpen = true;
    const loaded = (found: HomesToLet | null) => {
      if (isOpen) setHomes(found);
    };
    homesToLetAction(kept).then(loaded, () => loaded(null));
    return () => {
      isOpen = false;
    };
  }, [kept]);
  return homes;
}

const option = ({ id, name }: Home) => (
  <option key={id} value={id}>
    {name}
  </option>
);

/** Which home somebody applies for. */
export function HomeField({
  homes,
  kept,
  home,
  choose,
  problem,
}: {
  homes: HomesToLet | null | undefined;
  /** The one it is now, to be shown before the others are there. */
  kept?: Home;
  /** The id of the one that is chosen, or nothing. */
  home: string;
  choose: (id: string) => void;
  problem?: string;
}) {
  const missing = homes === null ? 'The homes could not be loaded. Try again.' : undefined;
  return (
    <Field label="Home" error={problem ?? missing}>
      <Select name="home" value={home} onChange={({ target }) => choose(target.value)} required>
        {!home && (
          <option value="" disabled>
            {homes === undefined ? 'Loading…' : homes?.length === 0 ? 'No homes' : 'Choose a home'}
          </option>
        )}
        {kept && !homes && option(kept)}
        {homes?.map((building) =>
          building.homes.length > 1 ? (
            <optgroup key={building.id} label={building.name}>
              {building.homes.map(option)}
            </optgroup>
          ) : (
            building.homes.map(option)
          ),
        )}
      </Select>
    </Field>
  );
}
