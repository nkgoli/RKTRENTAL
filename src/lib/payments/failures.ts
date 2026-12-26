/**
 * Why no money came. Every provider has words of its own for it, and its adapter finds the one of these
 * that fits: tenants and managers read the same everywhere.
 */
const TEXT = {
  declined: 'Declined by the bank',
  money: 'Not enough money',
  expired: 'Card expired',
  closed: 'Account closed',
  stopped: 'Stopped by the account holder',
  unusable: 'Payment method no longer works',
  limit: 'Over the payment limit',
  unconfirmed: 'Not confirmed with the bank',
  unsent: 'Never reached the bank',
  returned: 'Taken back by the bank',
} as const;
export type Failure = keyof typeof TEXT;

export const isFailure = (code: unknown): code is Failure =>
  typeof code === 'string' && Object.hasOwn(TEXT, code);

/** "Not enough money"; null where nobody said why. */
export const failureText = (code: string | null | undefined): string | null =>
  isFailure(code) ? TEXT[code] : null;

/** The same inside a sentence: "not enough money". */
export const failureWords = (code: string | null | undefined): string | null => {
  const text = failureText(code);
  return text && text[0].toLowerCase() + text.slice(1);
};

/** Asking the same card or account again is pointless after these, and can cost the landlord a fee. */
export const endsMethod = (failure: Failure): boolean =>
  ['expired', 'closed', 'stopped', 'unusable'].includes(failure);
