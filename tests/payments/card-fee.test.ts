import { describe, expect, it } from 'vitest';
import { cardFeeCents, cardFeeRate, cardFeeTerms, percent, rateFor } from '@/lib/payments/card-fee';
import { STATE_CODES } from '@/lib/lease-create/us-states';

const credit = { type: 'card', funding: 'credit' };

describe('what a card costs a tenant on top of the rent', () => {
  it('is what the state of the home allows, and never more than the card costs the landlord', () => {
    const others = STATE_CODES.filter((state) => cardFeeRate(state) !== 290);
    expect(others.map((state) => [state, cardFeeRate(state)])).toEqual([
      ['CT', 0],
      ['ME', 0],
      ['MA', 0],
      ['OK', 200],
    ]);
    expect(cardFeeRate('ma')).toBe(0);
    // Stripe keeps 2.9% and 30 cents.
    for (const cents of [1, 99, 100, 10_001, 97_325, 185_000, 999_999]) {
      const fee = cardFeeCents(credit, cents, cardFeeRate('TX'));
      expect(fee).toBeLessThanOrEqual(cents * 0.029);
      expect(Number.isInteger(fee)).toBe(true);
    }
    expect(cardFeeCents(credit, 185_000, 290)).toBe(5_365);
    expect(cardFeeCents(credit, 10_099, 290)).toBe(292);
    expect(cardFeeCents(credit, 185_000, 200)).toBe(3_700);
    expect(cardFeeCents(credit, 0, 290)).toBe(0);
    expect(cardFeeCents(credit, -5, 290)).toBe(0);
  });

  it('is nothing unless it is known to be a credit card', () => {
    for (const funding of ['debit', 'prepaid', 'something', null])
      expect(cardFeeCents({ type: 'card', funding }, 185_000, 290)).toBe(0);
    expect(rateFor({ type: 'ach', funding: 'credit' }, 290)).toBe(0);
    expect(rateFor(credit, 290)).toBe(290);
    // The landlord pays it.
    expect(cardFeeCents(credit, 185_000, 0)).toBe(0);
  });

  it('is said in short', () => {
    expect([290, 200].map(percent)).toEqual(['2.9%', '2%']);
    const text = (...states: string[]) => cardFeeTerms(states).text;
    expect(text()).toBe('2.9% on credit cards');
    expect(text('TX', 'NY', 'TX')).toBe('2.9% on credit cards');
    expect(text('OK')).toBe('2% on credit cards');
    expect(text('OK', 'TX')).toBe('2.9% on credit cards, 2% in Oklahoma');
    expect(text('MA', 'OK', 'CT', 'TX')).toBe(
      '2.9% on credit cards, 2% in Oklahoma, none in Connecticut and Massachusetts',
    );
    expect(cardFeeTerms(['ME', 'OK']).allowed).toBe(true);
    expect(cardFeeTerms(['ME', 'CT'])).toEqual({
      allowed: false,
      text: 'not allowed in Connecticut and Maine',
    });
  });
});
