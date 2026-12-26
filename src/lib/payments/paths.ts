import type { PaymentMethodType } from '@/lib/providers/types';

/** The way to the page where a tenant adds a bank account or a card, and back to where they came from. */

const METHODS = '/pay/methods';
/** The pages that somebody can come from. An address from outside must not lead anywhere else. */
const PAGES = ['/pay', '/pay/autopay', METHODS];
const HERE = 'http://here';

/** The page to go back to, with what was chosen there by then. */
export function backTo(value: string | null | undefined): string {
  if (!value?.startsWith('/') || !URL.canParse(value, HERE)) return PAGES[0];
  const { origin, pathname, search } = new URL(value, HERE);
  return origin === HERE && PAGES.includes(pathname) ? `${pathname}${search}` : PAGES[0];
}

/** The same page, told what came of it. */
export function tell(back: string, about: Record<string, string>): string {
  const { pathname, searchParams } = new URL(backTo(back), HERE);
  for (const [name, value] of Object.entries(about)) searchParams.set(name, value);
  return `${pathname}?${searchParams}`;
}

const address = (page: string, about: Record<string, string>) =>
  `${METHODS}/${page}?${new URLSearchParams(about)}`;

export const addPath = (type: PaymentMethodType, back: string) => address('new', { type, back });
/** Where the test provider's bank accounts and cards are. */
export const testPath = (type: PaymentMethodType, back: string) => address('test', { type, back });
/** Where the provider sends them once they are done. It puts the id of what they did in there. */
export const addedPath = (id: string, back: string) => `${address('added', { back })}&method=${id}`;
