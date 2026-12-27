// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  saveCards: vi.fn(),
  setUp: vi.fn(),
  stop: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/access', () => ({
  requireManagerRole: async () => ({
    organizationId: 'org',
    role: 'MANAGER',
    email: 'morgan@example.com',
  }),
}));
vi.mock('@/lib/ledger/automatic-fees', () => ({ setLateFees: mocks.save }));
vi.mock('@/lib/payments/settings', () => ({ changePaymentSettings: mocks.saveCards }));
vi.mock('@/lib/payments/accounts', () => ({ setUpOnline: mocks.setUp, stopOnline: mocks.stop }));
vi.mock('@/components/ui/Toast', () => ({ useToast: () => mocks.toast }));
import {
  setCardFeeAction,
  setCardsAction,
  setLateFeesAction,
  setOnlineAction,
} from '@/app/(manager)/payments/settings/actions';
import type { OnlineView } from '@/components/payments/OnlineSetting';
import { PaymentSettings } from '@/components/payments/PaymentSettings';
import type { LeaseFee } from '@/lib/ledger/automatic-fees';

const lease = (over: Partial<LeaseFee> = {}): LeaseFee => ({
  leaseId: 'elm',
  tenant: 'Alex Rivera',
  home: 'Maple Court · Unit 3A',
  off: false,
  graceDays: 5,
  leaseGraceDays: 5,
  cents: 7_500,
  leaseCents: 7_500,
  ...over,
});
const online = (over: Partial<OnlineView> = {}): OnlineView => ({
  state: 'on',
  test: false,
  takes: ['ach', 'card'],
  needsDetails: false,
  detailsDue: null,
  ...over,
});
type Settings = ComponentProps<typeof PaymentSettings>;
const cards = (over: Partial<Settings['cards']> = {}): Settings['cards'] => ({
  taken: true,
  fee: false,
  feeTerms: { allowed: true, text: '2.9% on credit cards' },
  ...over,
});
const autopays = (all: number, byCard = 0) => ({ all, byCard });
const settings = (over: Partial<Settings> = {}) => (
  <PaymentSettings
    online={online()}
    cards={cards()}
    autopays={autopays(0)}
    since={null}
    leases={[]}
    {...over}
  />
);
const row = (name: string) =>
  within(screen.getByRole('list', { name: 'Payment settings' }))
    .getAllByRole('listitem')
    .find((item) => item.textContent?.startsWith(name))!;
/** What a row says, without the question that is behind its switch. */
const says = (name: string) => {
  const about = row(name).cloneNode(true) as HTMLElement;
  about.querySelectorAll('dialog').forEach((dialog) => dialog.remove());
  return about.textContent;
};
const link = (name: string) => screen.getByRole('link', { name }).getAttribute('href');
const toggle = (name: string) => screen.getByRole('switch', { name });
const isOn = (name: string) => toggle(name).getAttribute('aria-checked') === 'true';
const LATE = 'Automatic late fees';
const CARDS = 'Cards';
const FEE = 'Tenants pay the card fee';
const ONLINE = 'Online payments';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.setUp.mockResolvedValue(true);
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
  };
});
afterEach(cleanup);

describe('online payments', () => {
  it('say how they stand, and what is to be done about it', () => {
    const { rerender } = render(settings({ online: online({ state: 'none', takes: [] }) }));
    const show = (over: Partial<OnlineView>) => rerender(settings({ online: online(over) }));
    expect(says(ONLINE)).toBe('Online payments · not connected to Stripe yet');
    // Nobody pays by card then.
    expect(screen.queryByRole('switch', { name: CARDS })).toBeNull();
    expect(screen.queryByRole('switch', { name: FEE })).toBeNull();
    expect(screen.queryByRole('switch', { name: ONLINE })).toBeNull();

    show({ state: 'demo', test: true, takes: [] });
    expect(says(ONLINE)).toBe('Online payments · test payments, no money moves');
    expect(within(row(ONLINE)).queryByRole('button')).toBeNull();

    show({ state: 'new', test: true, takes: [] });
    expect(says(ONLINE)).toBe(
      'Online payments · by bank or card, into your own Stripe account · test mode · Stripe’s feesSet up',
    );
    expect(link('Stripe’s fees')).toBe('https://stripe.com/pricing');
    rerender(settings({ online: online({ state: 'new' }), cards: cards({ taken: false }) }));
    expect(says(ONLINE)).toContain(' · by bank, into your own Stripe account · ');

    show({ state: 'details', takes: [], needsDetails: true });
    expect(says(ONLINE)).toBe('Online payments · Stripe needs your detailsContinue');
    expect(link('Continue')).toBe('/payments/online');

    show({ state: 'review', takes: [] });
    expect(says(ONLINE)).toBe('Online payments · Stripe is checking your details · Open Stripe');
    expect(link('Open Stripe')).toBe('https://dashboard.stripe.com');
    show({ state: 'refused', takes: [] });
    expect(says(ONLINE)).toBe('Online payments · Stripe can’t take this account · Open Stripe');

    show({});
    expect(says(ONLINE)).toBe('Online payments · by bank or card · Open Stripe');
    expect(isOn(ONLINE)).toBe(true);
    show({ takes: ['ach'], test: true });
    expect(says(ONLINE)).toBe('Online payments · by bank · test mode · Open Stripe');
    show({ takes: ['card'] });
    expect(says(ONLINE)).toBe('Online payments · by card · Open Stripe');
    // The bank part isn't ready, and the landlord doesn't want cards.
    show({ takes: [] });
    expect(says(ONLINE)).toBe('Online payments · only by card, and cards are off · Open Stripe');

    show({ needsDetails: true });
    expect(says(ONLINE)).toBe(
      'Online payments · Stripe needs more details · Open StripeAdd details',
    );
    show({ needsDetails: true, detailsDue: '2027-01-15T12:00:00.000Z' });
    expect(says(ONLINE)).toBe(
      'Online payments · Stripe needs more details by Jan 15, 2027 · Open StripeAdd details',
    );
    expect(link('Add details')).toBe('/payments/online');

    show({ state: 'off', needsDetails: true });
    expect(says(ONLINE)).toBe('Online payments · by bank or card · Open Stripe');
    expect(isOn(ONLINE)).toBe(false);
  });

  it('open an account at Stripe, and go on to its page', async () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, assign });
    render(settings({ online: online({ state: 'new', takes: [] }) }));
    const button = screen.getByRole('button', { name: 'Set up' });
    mocks.setUp.mockRejectedValueOnce(new Error('offline'));
    await userEvent.click(button);
    expect(mocks.toast.error).toHaveBeenLastCalledWith('Stripe can’t be reached. Try again later.');
    mocks.setUp.mockResolvedValueOnce(false);
    await userEvent.click(button);
    expect(mocks.toast.error).toHaveBeenLastCalledWith('This server isn’t connected to Stripe.');
    expect(assign).not.toHaveBeenCalled();
    await userEvent.click(button);
    expect(assign).toHaveBeenCalledWith('/payments/online');
    expect(mocks.setUp).toHaveBeenLastCalledWith(
      expect.objectContaining({ organizationId: 'org', email: 'morgan@example.com' }),
    );
    vi.unstubAllGlobals();
  });

  it('are switched off after a question, and on again without one', async () => {
    const { rerender } = render(settings({ autopays: autopays(3) }));
    const ask = async () => {
      await userEvent.click(toggle(ONLINE));
      return screen.getByRole('dialog', { name: 'Turn off online payments?' });
    };
    expect((await ask()).textContent).toContain('Autopay stops for 3 tenants.');
    expect(mocks.stop).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(mocks.stop).toHaveBeenCalledWith('org');
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Online payments are off');

    rerender(settings({ autopays: autopays(1) }));
    expect((await ask()).textContent).toContain('Autopay stops for one tenant.');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    rerender(settings());
    expect((await ask()).textContent).not.toContain('Autopay');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(mocks.stop).toHaveBeenCalledOnce();

    rerender(settings({ online: online({ state: 'off' }) }));
    await userEvent.click(toggle(ONLINE));
    expect(mocks.setUp).toHaveBeenCalledOnce();
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Online payments are on');
    expect(await setOnlineAction('yes' as never)).toHaveProperty('problem');
    expect(mocks.setUp).toHaveBeenCalledOnce();
  });
});

describe('cards', () => {
  it('can be switched off, after a question where somebody’s autopay would stop', async () => {
    const { rerender } = render(settings({ autopays: autopays(2) }));
    expect(says(CARDS)).toBe('Cards · Stripe keeps 2.9% + 30¢');
    await userEvent.click(toggle(CARDS));
    expect(mocks.saveCards).toHaveBeenLastCalledWith('org', { takesCards: false });
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Cards are off');

    rerender(settings({ autopays: autopays(3, 1) }));
    await userEvent.click(toggle(CARDS));
    const ask = () => screen.getByRole('dialog', { name: 'Turn off cards?' });
    expect(ask().textContent).toContain('Autopay stops for one tenant who pays by card.');
    await userEvent.click(within(ask()).getByRole('button', { name: 'Cancel' }));
    expect(mocks.saveCards).toHaveBeenCalledOnce();
    rerender(settings({ autopays: autopays(3, 2) }));
    await userEvent.click(toggle(CARDS));
    expect(ask().textContent).toContain('Autopay stops for 2 tenants who pay by card.');
    await userEvent.click(within(ask()).getByRole('button', { name: 'Turn off' }));
    expect(mocks.saveCards).toHaveBeenCalledTimes(2);

    // There is no fee without cards, and they come back without a question.
    rerender(settings({ cards: cards({ taken: false }) }));
    expect(screen.queryByRole('switch', { name: FEE })).toBeNull();
    await userEvent.click(toggle(CARDS));
    expect(mocks.saveCards).toHaveBeenLastCalledWith('org', { takesCards: true });
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Cards are on');
    expect(await setCardsAction('yes' as never)).toHaveProperty('problem');
    expect(mocks.saveCards).toHaveBeenCalledTimes(3);
  });
});

describe('the card fee', () => {
  it('is the landlord’s until they pass it on, which has rules', async () => {
    const { rerender } = render(settings());
    expect(says(FEE)).toBe('Tenants pay the card fee · 2.9% on credit cards');
    expect(isOn(FEE)).toBe(false);
    await userEvent.click(toggle(FEE));
    const ask = screen.getByRole('dialog', { name: 'Let tenants pay the card fee?' });
    expect(ask.textContent).toContain('Visa asks for 30 days’ notice');
    expect(link('Stripe’s rules for card fees')).toBe(
      'https://docs.stripe.com/payments/cards/surcharge',
    );
    expect(mocks.saveCards).not.toHaveBeenCalled();
    await userEvent.click(within(ask).getByRole('button', { name: 'Turn on' }));
    expect(mocks.saveCards).toHaveBeenLastCalledWith('org', { passProcessingFees: true });
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Tenants pay the card fee');

    rerender(settings({ cards: cards({ fee: true }) }));
    expect(isOn(FEE)).toBe(true);
    await userEvent.click(toggle(FEE));
    expect(mocks.saveCards).toHaveBeenLastCalledWith('org', { passProcessingFees: false });
    expect(mocks.toast.success).toHaveBeenLastCalledWith('You pay the card fee');
    expect(await setCardFeeAction('yes' as never)).toHaveProperty('problem');
    expect(mocks.saveCards).toHaveBeenCalledTimes(2);
  });

  it('can’t be passed on where the law forbids it', async () => {
    const feeTerms = { allowed: false, text: 'not allowed in Connecticut' };
    render(settings({ cards: cards({ fee: true, feeTerms }) }));
    expect(says(FEE)).toBe('Tenants pay the card fee · not allowed in Connecticut');
    expect(isOn(FEE)).toBe(false);
    expect(toggle(FEE)).toHaveProperty('disabled', true);
    await userEvent.click(toggle(FEE));
    expect(mocks.saveCards).not.toHaveBeenCalled();
  });
});

describe('automatic late fees', () => {
  it('say when they are added, and since when they are', () => {
    const { rerender } = render(settings());
    expect(row(LATE).textContent).toBe('Automatic late fees · the day after the grace period');
    expect(isOn(LATE)).toBe(false);
    rerender(settings({ since: '2026-12-26T17:00:00.000Z' }));
    expect(row(LATE).textContent).toBe(
      'Automatic late fees · the day after the grace period · since Dec 26, 2026',
    );
    expect(isOn(LATE)).toBe(true);
    // Without a lease there is nothing more to say.
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('are turned on and off for the landlord who is signed in', async () => {
    const { rerender } = render(settings());
    await userEvent.click(toggle(LATE));
    expect(mocks.save).toHaveBeenLastCalledWith('org', true);
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Automatic late fees are on');
    rerender(settings({ since: '2026-12-26T17:00:00.000Z' }));
    await userEvent.click(toggle(LATE));
    expect(mocks.save).toHaveBeenLastCalledWith('org', false);
    expect(mocks.toast.success).toHaveBeenLastCalledWith('Automatic late fees are off');
  });

  it('stay as they were when that was not saved', async () => {
    render(settings());
    mocks.save.mockRejectedValueOnce(new Error('offline'));
    await userEvent.click(toggle(LATE));
    expect(mocks.toast.error).toHaveBeenLastCalledWith('That was not saved. Try again.');
    await waitFor(() => expect(isOn(LATE)).toBe(false));
    expect(await setLateFeesAction('yes' as never)).toHaveProperty('problem');
    expect(mocks.save).toHaveBeenCalledOnce();
    expect(mocks.toast.success).not.toHaveBeenCalled();
  });
});

describe('what each lease charges', () => {
  it('is its own fee, or what the law of its state makes of it', () => {
    render(
      settings({
        leases: [
          lease(),
          lease({ leaseId: 'maine', graceDays: 15, cents: 6_940, home: '18 Elm Street' }),
          lease({ leaseId: 'none', graceDays: 2, leaseGraceDays: 1, cents: 0, leaseCents: 0 }),
        ],
      }),
    );
    const table = screen.getByRole('table');
    const rows = within(table).getAllByRole('row').slice(1);
    const cells = (row: HTMLElement) =>
      within(row)
        .getAllByRole('cell')
        .map(({ textContent }) => textContent);
    expect(rows.map(cells)).toEqual([
      ['Maple Court · Unit 3A', '5 days of grace', '$75'],
      ['18 Elm Street', '15 days of grace5 in the lease', '$69.40$75 in the lease'],
      // The law only says something about it where there is a fee.
      ['Maple Court · Unit 3A', '1 day of grace', 'None'],
    ]);
    expect(within(rows[0]).getByRole('link', { name: 'Alex Rivera' }).getAttribute('href')).toBe(
      '/leases/elm?tab=payments',
    );
  });

  it('isn’t added by itself on a lease where a manager turned that off', () => {
    const leases = [lease({ off: true }), lease({ off: true, cents: 0, leaseCents: 0 })];
    const fees = () =>
      [...screen.getByRole<HTMLTableElement>('table').tBodies[0].rows].map(
        ({ cells }) => [...cells].at(-1)!.textContent,
      );
    const { rerender } = render(settings({ since: '2026-12-01T00:00:00.000Z', leases }));
    expect(fees()).toEqual(['$75Not automatic', 'None']);
    // Nobody's is, then.
    rerender(settings({ since: null, leases }));
    expect(fees()).toEqual(['$75', 'None']);
  });
});
