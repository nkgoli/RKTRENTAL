import type { Office } from './landlord';

export type Person = keyof Office['user'];

/** Those who help the landlord with a part of the work, and what that is. */
export const HELPERS = { repairs: 'REPAIRS', leasing: 'LEASING', books: 'MONEY' } as const;
export type Helper = keyof typeof HELPERS;
export const isHelper = (person: Person): person is Helper => person in HELPERS;
export const helpers = Object.keys(HELPERS) as Helper[];
/** As the app sees them. */
export const asMember = (helper: Helper) => ({ role: 'HELPER', areas: [HELPERS[helper]] });

type Tree = { [name: string]: string | Tree };
export const at = (office: Office, place: string) =>
  place.split('.').reduce<unknown>((node, name) => (node as Tree)[name], office) as string;

/** An office that remembers what was taken from it. */
export function watched(office: Office) {
  const taken = new Set<string>();
  const watch = (node: Tree, above: string[]): Tree =>
    new Proxy(node, {
      get(_, name: string) {
        const value = node[name];
        if (typeof value === 'object') return watch(value, [...above, name]);
        if (typeof value === 'string') taken.add([...above, name].join('.'));
        return value;
      },
    });
  return { office: watch(office as unknown as Tree, []) as unknown as Office, taken };
}

/** Our own office, with some things of theirs in it. */
export function mixed(ours: Office, theirs: Office, places: string[]): Office {
  const copy = structuredClone(ours) as unknown as Tree;
  for (const place of places) {
    const names = place.split('.');
    const last = names.pop()!;
    const node = names.reduce((tree, name) => tree[name] as Tree, copy);
    node[last] = at(theirs, place);
  }
  return copy as unknown as Office;
}
/** One thing of theirs among ours, and one of ours among theirs, for each thing that is sent. */
export function mixes(taken: string[]): string[][] {
  // A day is the same for everybody.
  const places = taken.filter((place) => !/^(day|month)\b/.test(place));
  if (places.length < 2) return [];
  const some = places.flatMap((place) => [[place], places.filter((other) => other !== place)]);
  return [...new Map(some.map((one) => [one.join(' '), one])).values()];
}
