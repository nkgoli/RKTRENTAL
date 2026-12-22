import type { StateLaw } from './state-leases';
import type { StateCode } from './us-states';

export const STATE_LAW: Partial<Record<StateCode, StateLaw>> = {
  TX: {
    rules: {
      deposit_return_period: { value: '30 days', cite: 'Tex. Prop. Code § 92.103', url: 'https://law.justia.com/codes/texas/property-code/title-8/chapter-92/subchapter-c/section-92-103' },
      landlord_notice_period: { value: 'one month', cite: 'Tex. Prop. Code § 91.001', url: 'https://law.justia.com/codes/texas/property-code/title-8/chapter-91/section-91-001/' },
      tenant_notice_period: { value: 'one month', cite: 'Tex. Prop. Code § 91.001', url: 'https://law.justia.com/codes/texas/property-code/title-8/chapter-91/section-91-001/' },
    },
  },
};
