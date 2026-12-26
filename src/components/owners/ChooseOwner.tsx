'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { chooseOwnerAction, type OwnerChoice } from '@/app/(manager)/owners/actions';
import { useMember } from '@/components/shell/member';
import { Avatar, Button, Dialog, SearchInput } from '@/components/ui';
import { mayOpen } from '@/lib/auth/areas';
import type { SavedOwner } from '@/lib/owners/service';
import { initials } from '@/lib/properties/format';
import { OwnerDialog } from './OwnerDialog';
import styles from './owners.module.css';

/** More than this and the list needs a search. */
const MANY = 8;

export const ownersMatching = <T extends { name: string; email: string }>(
  owners: T[],
  query: string,
) => {
  const words = query.trim().toLowerCase().split(/\s+/);
  return owners.filter(({ name, email }) => {
    const text = `${name} ${email}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
};

/**
 * Says who owns a property where that is missing: somebody known, or somebody new. Only for whoever
 * runs the company.
 */
export function ChooseOwner({
  property,
  owners,
  className = styles.link,
  onChosen,
}: {
  property: { id: string; name: string };
  owners: SavedOwner[];
  className?: string;
  /** Shows the page again when left out. */
  onChosen?: (choice: OwnerChoice) => void;
}) {
  const router = useRouter();
  const theirs = mayOpen(useMember(), '/owners');
  const [view, setView] = useState<'closed' | 'list' | 'new'>('closed');
  const [added, setAdded] = useState<SavedOwner[]>([]);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState('');
  const [pending, start] = useTransition();
  const known = [...added, ...owners.filter(({ id }) => !added.some((owner) => owner.id === id))];
  const found = ownersMatching(known, query);

  const choose = (ownerId: string) =>
    start(async () => {
      setMessage('');
      try {
        const choice = await chooseOwnerAction(property.id, ownerId);
        if ('owner' in choice) {
          setView('closed');
          if (onChosen) onChosen(choice);
          else router.refresh();
          return;
        }
        setMessage(choice.message);
      } catch {
        setMessage('The owner could not be saved. Try again.');
      }
    });

  if (!theirs) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => setView('list')}>
        Choose an owner
      </button>
      <Dialog
        open={view === 'list'}
        onClose={() => setView('closed')}
        eyebrow={property.name}
        title="Choose an owner"
        size="sm"
      >
        {known.length > MANY && (
          <SearchInput
            placeholder="Search owners"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        )}
        {found.length > 0 && (
          <ul className={styles.choices} aria-label="Owners">
            {found.map(({ id, name, email }) => (
              <li key={id}>
                <button type="button" disabled={pending} onClick={() => choose(id)}>
                  <span aria-hidden="true">
                    <Avatar initials={initials(name)} />
                  </span>
                  <span className={styles.who}>
                    <strong>{name}</strong>
                    <span>{email}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {known.length > 0 && !found.length && <p className={styles.none}>No matches.</p>}
        {message && (
          <p className={styles.problem} role="alert">
            {message}
          </p>
        )}
        <Button icon="plus" block disabled={pending} onClick={() => setView('new')}>
          New owner
        </Button>
      </Dialog>
      {view === 'new' && (
        <OwnerDialog
          onClose={() => setView('list')}
          onSaved={(owner) => {
            setAdded((before) => [owner, ...before]);
            setQuery('');
            setView('list');
            choose(owner.id);
          }}
        />
      )}
    </>
  );
}
