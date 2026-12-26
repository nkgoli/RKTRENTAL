import { isAway } from '@/lib/providers/stripe/answers';

/** Without an answer to so many, there is none for the rest of them either. */
const TRIES = 3;

/**
 * Asks the provider about one thing after the other. Where it gives no answer, the next round asks again,
 * and the others still get theirs: `of` says whose it is. Once the provider can't be reached at all,
 * nobody is kept waiting any longer. True when all of them got one.
 */
export async function askEach<T>(
  all: readonly T[],
  of: (one: T) => string,
  ask: (one: T) => Promise<unknown>,
): Promise<boolean> {
  const silent = new Map<string, number>();
  let away = 0;
  let answered = true;
  for (const one of all) {
    const whose = of(one);
    const tries = silent.get(whose) ?? 0;
    if (tries === TRIES) continue;
    try {
      await ask(one);
      silent.delete(whose);
    } catch (error) {
      console.error('The payments provider gave no answer', error);
      answered = false;
      silent.set(whose, tries + 1);
      if (isAway(error) && ++away === TRIES) break;
    }
  }
  return answered;
}
