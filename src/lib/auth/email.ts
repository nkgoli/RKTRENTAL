/**
 * Finds accounts by email, whatever the case. Prisma compares with ILIKE here, which reads the "_" in
 * "sam_lee@…" as any character and would find "sam.lee@…" as well, so those signs are escaped.
 */
export const emailIs = (email: string) => ({
  equals: email
    .trim()
    .toLowerCase()
    .replace(/[\\%_]/g, '\\$&'),
  mode: 'insensitive' as const,
});

export const sameEmail = (a: string | null | undefined, b: string | null | undefined) =>
  a?.trim().toLowerCase() === b?.trim().toLowerCase();
