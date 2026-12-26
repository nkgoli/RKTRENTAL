/** What a page has under a word from its address. "toString", say, is no word of its own. */
export const own = <T>(texts: Record<string, T>, word: string | undefined): T | undefined =>
  word !== undefined && Object.hasOwn(texts, word) ? texts[word] : undefined;
