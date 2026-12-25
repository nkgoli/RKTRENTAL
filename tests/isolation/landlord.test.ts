import './mocks';
import { describe, expect, it } from 'vitest';
import { begin, db, end } from './frame';
import { completeLandlord } from './landlord';
import { sumsOf, TABLES } from './secrets';

describe.skipIf(process.env.RUN_DB_INTEGRATION !== '1')('the landlord of these tests', () => {
  // Whoever adds a table gives them something in it, or nobody would notice what it lets through.
  it('has something in every table', async () => {
    await begin();
    try {
      const { organizationId } = await completeLandlord(db, 'Bramblewick');
      const filled = await sumsOf(db, [organizationId]);
      expect(
        TABLES.map(({ name }) => name).filter((name) => !filled.has(`${organizationId} ${name}`)),
      ).toEqual([]);
    } finally {
      await end();
    }
  }, 60_000);
});
