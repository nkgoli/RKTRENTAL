'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useEntry } from '@/components/look/useEntry';
import { Button, Check, Field, Select, useToast } from '@/components/ui';
import { usd } from '@/lib/homes/look';
import { listText } from '@/lib/lease-create/format';
import type { HomeChoices } from '@/lib/leases/home';
import type { FieldProblems } from '@/lib/leases/term-fields';
import { changeHomeAction, homesToChooseAction, type OwedByName } from './home-actions';
import { OwedToday } from './OwedToday';
import { SaveDialog } from './SaveDialog';
import { SendAgain, Signatures } from './Signatures';

const FAILED = 'The homes could not be loaded. Try again.';

/** The home of a lease that was entered for the wrong one. */
export function ChangeHomeDialog({
  leaseId,
  place,
  close,
  done,
}: {
  leaseId: string;
  /** The home it has. */
  place: string;
  close: () => void;
  /** Saved, for the home of that name. */
  done: (name: string) => void;
}) {
  const [choices, setChoices] = useState<HomeChoices | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState('');
  const [signatures, setSignatures] = useState('');
  // It is saved once somebody has seen what it does to the money that is owed.
  const [question, setQuestion] = useState<OwedByName | null>(null);
  useEffect(() => {
    let isOpen = true;
    const loaded = (found: HomeChoices | null) => {
      if (!isOpen) return;
      setChoices(found);
      setFailed(!found);
    };
    homesToChooseAction(leaseId).then(loaded, () => loaded(null));
    return () => {
      isOpen = false;
    };
  }, [leaseId]);

  const homes = choices?.buildings.flatMap((building) => building.homes) ?? [];
  const home = homes.find(({ id }) => id === chosen);
  const { save, forget, ...entry } = useEntry<FieldProblems>({
    noun: 'lease',
    id: null,
    onSave: async (_, data) => {
      const answer = await changeHomeAction(leaseId, data);
      if (!('owed' in answer)) return answer;
      setQuestion(answer);
      return { problems: {} };
    },
    onSaved: () => done(home?.name ?? ''),
  });
  const { problems } = entry;
  // Nothing else is asked about a home that it can't go to.
  const { swap, signed, sent, rentCents: listed } = home?.problem ? {} : (home ?? {});
  const rent = choices?.rent;
  return (
    <SaveDialog
      title="Change home"
      eyebrow={place}
      verb={question ? 'Confirm' : swap ? 'Swap' : 'Save'}
      entry={entry}
      save={(data) => {
        if (question) data.set('confirmed', 'yes');
        save(data);
      }}
      close={close}
    >
      <Field label="Home" error={problems.home ?? home?.problem ?? (failed ? FAILED : undefined)}>
        <Select
          name="home"
          value={chosen}
          onChange={({ target }) => {
            setChosen(target.value);
            setQuestion(null);
            forget();
          }}
          required
        >
          <option value="">{choices && !homes.length ? 'No other homes' : 'Choose a home'}</option>
          {choices?.buildings.map((building) => (
            <optgroup key={building.id} label={building.name}>
              {building.homes.map(({ id, name, who }) => (
                <option key={id} value={id}>
                  {name} · {who}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </Field>
      {swap && (
        <p role="status">
          {listText(swap.people)} {swap.people.length > 1 ? 'move' : 'moves'} to {place}.
          <input type="hidden" name="swap" value={swap.leaseId} />
        </p>
      )}
      {rent && listed && listed !== rent.cents ? (
        <Check
          // Each home comes with its own.
          key={chosen}
          name="listed"
          label={`Change ${rent.withDeposit ? 'rent and deposit' : 'rent'} to ${usd(listed)}`}
          defaultChecked={rent.isListed}
        />
      ) : null}
      {(signed || problems.signatures) && (
        <Signatures
          value={signatures}
          choose={(value) => {
            setQuestion(null);
            setSignatures(value);
          }}
          problem={problems.signatures}
        />
      )}
      {sent && <SendAgain />}
      {question && <OwedToday owed={question.owed} />}
    </SaveDialog>
  );
}

/** The same from a lease's own page. */
export function ChangeHome({ leaseId, place }: { leaseId: string; place: string }) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" size="sm" aria-label="Change home" onClick={() => setOpen(true)}>
        Change
      </Button>
      {open && (
        <ChangeHomeDialog
          leaseId={leaseId}
          place={place}
          close={() => setOpen(false)}
          done={(name) => {
            toast.success(`Moved to ${name}`);
            setOpen(false);
            router.refresh();
          }}
        />
      )}
    </>
  );
}
