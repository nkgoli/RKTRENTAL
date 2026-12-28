'use client';

import { useEffect, useState } from 'react';
import { loadFactsAction, saveFactsAction } from '@/app/(manager)/properties/home-actions';
import type { UnitInput } from '@/lib/properties/validation';
import { EntryForm } from '../look/EntryForm';
import look from '../look/look.module.css';
import { Alert } from '../ui';
import { cx } from '../ui/cx';
import { FactFields, nounOf } from './Facts';
import styles from './homes.module.css';

/** What a home is like, put right beside the page it was opened from. */
export function FactsForm({
  home,
  first,
  done,
  cancel,
}: {
  home: string;
  /** The field somebody came for. */
  first?: string;
  done: () => void;
  cancel: () => void;
}) {
  /** Null when it could not be loaded. */
  const [facts, setFacts] = useState<UnitInput | null | undefined>();
  useEffect(() => {
    let isOpen = true;
    const loaded = (found: UnitInput | null) => isOpen && setFacts(found);
    loadFactsAction(home).then(loaded, () => loaded(null));
    return () => {
      isOpen = false;
    };
  }, [home]);
  if (!facts)
    return (
      <div className={look.form} aria-busy={facts === undefined}>
        {facts === null ? (
          <Alert tone="error">The details could not be loaded. Try again.</Alert>
        ) : (
          <div className={cx(look.wait, styles.letter)} />
        )}
        <div className={look.end}>
          <button type="button" className="btn btn-secondary" onClick={cancel}>
            Cancel
          </button>
        </div>
      </div>
    );
  // On a phone the keyboard would cover half of the form before anybody has read it.
  const fine = window.matchMedia('(pointer: fine)').matches;
  const noun = nounOf(facts);
  return (
    <EntryForm
      noun={noun}
      title={`Edit ${noun}`}
      id={home}
      onSave={(_, data) => saveFactsAction(home, data)}
      done={done}
      cancel={cancel}
    >
      {(problems) => (
        <FactFields
          facts={facts}
          problems={problems}
          first={first ?? (fine ? (facts.number === null ? 'bedrooms' : 'number') : undefined)}
        />
      )}
    </EntryForm>
  );
}
