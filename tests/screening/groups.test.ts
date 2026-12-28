import { expect, it } from 'vitest';
import { groupStatus } from '@/lib/screening/groups';

it('speaks for a household with whoever is furthest along', () => {
  expect(groupStatus(['SUBMITTED', 'APPROVED', 'WITHDRAWN'])).toBe('APPROVED');
  expect(groupStatus(['SCREENING', 'REVIEW'])).toBe('REVIEW');
  // As long as one of them still wants the home, it is about them.
  expect(groupStatus(['WITHDRAWN', 'DECLINED', 'SUBMITTED'])).toBe('SUBMITTED');
  expect(groupStatus(['WITHDRAWN', 'DECLINED'])).toBe('DECLINED');
  expect(groupStatus(['WITHDRAWN', 'WITHDRAWN'])).toBe('WITHDRAWN');
  expect(groupStatus([])).toBe('SUBMITTED');
});
