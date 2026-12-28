/** Looked for as it stands: "%" and "_" mean any letters to the database where the case doesn't count. */
export const literal = (text: string): string => text.replace(/[\\%_]/g, '\\$&');
