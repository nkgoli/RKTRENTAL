/** What a tenant answered about a repair. There are no columns for it, so it heads the description. */

export const ENTRY_OPTIONS = {
  key: 'Vendor may enter with manager key',
  home: 'I need to be home — call first',
} as const;
export type EntryChoice = keyof typeof ENTRY_OPTIONS;

export const composeDescription = (
  { category, where, entry }: { category: string; where?: string; entry: EntryChoice },
  text: string,
) =>
  [
    `Category: ${category}`,
    where && `Where: ${where}`,
    `Entry permission: ${ENTRY_OPTIONS[entry]}`,
    `\n${text}`,
  ]
    .filter(Boolean)
    .join('\n');

export function parseDescription(description: string | null) {
  const text = (description ?? '').replace(/\r\n/g, '\n');
  const match =
    /^Category:[ \t]*([^\n]*)\n(?:Where:[ \t]*([^\n]*)\n)?(?:Entry permission:[ \t]*([^\n]*)\n)?\n?([\s\S]*)$/.exec(
      text,
    );
  if (!match) return { category: null, where: null, entry: null, text };
  const [, category, where, entry, rest] = match;
  return {
    category: category.trim() || null,
    where: where?.trim() || null,
    entry: entry?.trim() || null,
    text: rest,
  };
}
