import { signed } from '@/lib/money/look';
import type { Amount } from '@/lib/taxes/core';

const THIN_SPACE = '\u202f';

/** "$9,480", or "≈$9,480" where some of it was worked out. */
export const about = ({ cents, estimated }: Pick<Amount, 'cents' | 'estimated'>): string =>
  `${estimated ? `≈${cents < 0 ? THIN_SPACE : ''}` : ''}${signed(cents)}`;

/** The same for one line, with a dash as long as nobody knows. */
export const lineAbout = (line?: Amount): string =>
  line?.missing && !line.cents ? '–' : about(line ?? { cents: 0, estimated: false });

/** How it ended: "$2,340", which was a loss. */
export const resultOf = ({ cents, estimated }: Amount) => ({
  word: cents < 0 ? 'Loss' : 'Income',
  amount: about({ cents: Math.abs(cents), estimated }),
});
