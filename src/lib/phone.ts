/** Calls a number, however it was written down. */
export const callTo = (phone: string) => `tel:${phone.replace(/[^\d+]/g, '')}`;

/**
 * A number the way texts are sent to it: +15125550100. One without a country is in the United States.
 * Null for what can't be a whole number.
 */
export function textTo(phone: string): string | null {
  const digits = phone.replace(/\D/g, '');
  if (phone.trim().startsWith('+')) return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  return /^1?[2-9]\d{9}$/.test(digits) ? `+1${digits.slice(-10)}` : null;
}
