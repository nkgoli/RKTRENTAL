import type { Company } from '@/lib/company/core';

/** A company that has said no more than what it is called, unless a test says more. */
export const company = (name = 'Harbor Homes', over: Partial<Company> = {}): Company => ({
  ...{ name, address: null, phone: null, email: null, logo: null },
  ...over,
});
