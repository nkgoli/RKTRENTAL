'use client';

import { useRef, useState } from 'react';
import { chooseTemplatesAction } from '@/app/(manager)/leases/templates/actions';
import { listText } from '@/lib/lease-create/format';
import type { TemplateProperty } from '@/lib/lease-create/template-service';
import { stateCode } from '@/lib/lease-create/us-states';
import { SearchInput, useToast } from '../ui';
import styles from './templates.module.css';

/** With more than these it is quicker to search. */
const MANY = 8;

type Choices = Record<string, string | null>;

/** Which of them start their next lease from the template. */
export const usersOf = (id: string, properties: TemplateProperty[]): TemplateProperty[] =>
  properties.filter(({ template }) => template?.id === id);

/** The properties of the template's state. One for any state is for all of them. */
export function nearOf(state: string | null | undefined, properties: TemplateProperty[]) {
  const code = stateCode(state);
  return code ? properties.filter((one) => stateCode(one.state) === code) : properties;
}

/** "Maple Court and Oak Bend House", or how many. */
export function saysUsers(users: TemplateProperty[], all: number): string {
  if (!users.length) return 'None';
  if (users.length === all && all > 1) return `All ${all}`;
  const names = users.map(({ name }) => name);
  return names.length > 3
    ? `${names.slice(0, 2).join(', ')} and ${names.length - 2} more`
    : listText(names);
}

/** Gives the template to properties, and takes it back. Each change is saved at once. */
export function Properties({
  template,
  properties,
  reload,
}: {
  template: { id: string; state?: string | null };
  properties: TemplateProperty[];
  /** Loads the properties again after a change. */
  reload: () => Promise<void>;
}) {
  const toast = useToast();
  const [query, setQuery] = useState('');
  /** What was chosen here, until the server has answered. */
  const [asked, setAsked] = useState<Choices>({});
  const waiting = useRef(0);
  // Taken back, a property has the template again that it came with.
  const [before] = useState(
    () => new Map(properties.map((one) => [one.id, one.defaultLeaseTemplateId])),
  );
  const { id } = template;

  const without = (one: TemplateProperty) => {
    const own = before.get(one.id);
    return own && own !== id ? own : null;
  };
  const uses = (one: TemplateProperty) =>
    (one.id in asked ? (asked[one.id] ?? one.usual) : one.template?.id) === id;
  /** Its usual template: there is no other to go back to. */
  const stays = (one: TemplateProperty) => uses(one) && (without(one) ?? one.usual) === id;

  async function choose(some: TemplateProperty[], on: boolean) {
    const choices: Choices = Object.fromEntries(
      some.filter((one) => uses(one) !== on).map((one) => [one.id, on ? id : without(one)]),
    );
    setAsked((now) => ({ ...now, ...choices }));
    waiting.current += 1;
    const result = await chooseTemplatesAction(choices).catch(() => ({
      error: 'The properties could not be updated.',
    }));
    if ('error' in result) toast.error(result.error);
    waiting.current -= 1;
    if (waiting.current) return;
    await reload();
    if (!waiting.current) setAsked({});
  }

  const near = nearOf(template.state, properties);
  const words = query.trim().toLowerCase();
  const shown = [...near, ...properties.filter((one) => !near.includes(one))].filter(({ name }) =>
    name.toLowerCase().includes(words),
  );
  const on = near.filter(uses);
  return (
    <>
      {properties.length > MANY && (
        <SearchInput
          aria-label="Search properties"
          placeholder="Search properties"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      <ul className={styles.properties}>
        {near.length > 1 && !words && (
          <li>
            <label>
              <input
                type="checkbox"
                checked={on.length === near.length}
                disabled={near.every(stays)}
                ref={(box) => {
                  if (box) box.indeterminate = on.length > 0 && on.length < near.length;
                }}
                onChange={(event) =>
                  void choose(
                    near.filter((one) => !stays(one)),
                    event.target.checked,
                  )
                }
              />
              <span>All {near.length}</span>
            </label>
          </li>
        )}
        {shown.map((one) => (
          <li key={one.id}>
            <label>
              <input
                type="checkbox"
                checked={uses(one)}
                disabled={stays(one)}
                onChange={(event) => void choose([one], event.target.checked)}
              />
              <span>{one.name}</span>
              {!uses(one) && !(one.id in asked) && <small>{one.template?.name}</small>}
            </label>
          </li>
        ))}
      </ul>
      {!shown.length && <p className={styles.nothing}>Nothing found</p>}
    </>
  );
}
