/**
 * Test data is only written to a database that is thrown away afterwards. `npm run test:e2e` says
 * that this one is, with E2E_THROWAWAY_DATABASE.
 */
export function needsThrowawayDatabase() {
  const { hostname } = new URL(process.env.DATABASE_URL ?? 'none:');
  if (process.env.E2E_THROWAWAY_DATABASE !== '1' || !['localhost', '127.0.0.1'].includes(hostname))
    throw new Error('These tests change data. Run them with `npm run test:e2e`.');
}
