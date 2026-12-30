import { defineConfig, devices } from '@playwright/test';

const port = Number(process.env.PORT ?? 3000);
const baseURL = process.env.PLAYWRIGHT_BASE_URL ?? `http://127.0.0.1:${port}`;

// Every suite shares one seeded database and one server, so run serially. `npm run test:e2e`
// (scripts/e2e.mjs) provisions the database; set PLAYWRIGHT_BASE_URL to reuse a running server.
const suites: { dir: string; viewport?: { width: number; height: number } }[] = [
  { dir: 'a11y' },
  // Cards, tables and page edges at three widths.
  { dir: 'layout' },
  { dir: 'e2e' },
  { dir: 'auth' },
  { dir: 'isolation' },
  { dir: 'today', viewport: { width: 1440, height: 900 } },
  { dir: 'homes', viewport: { width: 1440, height: 900 } },
  { dir: 'money', viewport: { width: 1440, height: 900 } },
  { dir: 'taxes', viewport: { width: 1440, height: 900 } },
  { dir: 'leasing', viewport: { width: 1440, height: 900 } },
  { dir: 'listings', viewport: { width: 1440, height: 900 } },
  { dir: 'team' },
  { dir: 'company' },
  { dir: 'messages' },
  { dir: 'properties' },
  { dir: 'tenants' },
  { dir: 'applications' },
  { dir: 'leases' },
  { dir: 'rules' },
  { dir: 'notes' },
  { dir: 'condition' },
  { dir: 'deposits' },
  { dir: 'lease-create' },
  { dir: 'lease-templates' },
  { dir: 'documents' },
  { dir: 'portfolio' },
  { dir: 'integrations' },
  { dir: 'ledger' },
  { dir: 'returns' },
  { dir: 'rent-comps' },
  { dir: 'screening', viewport: { width: 1280, height: 1000 } },
  { dir: 'maintenance', viewport: { width: 1440, height: 1000 } },
  { dir: 'notifications', viewport: { width: 1440, height: 1000 } },
  { dir: 'tenant-pay', viewport: { width: 390, height: 844 } },
  { dir: 'tenant-portal', viewport: { width: 390, height: 844 } },
  { dir: 'tenant-repairs', viewport: { width: 390, height: 844 } },
  // Rent-roll row menus, reminders and shared RowMenu consumers.
  { dir: 'payments', viewport: { width: 1440, height: 1000 } },
];

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  use: { baseURL, screenshot: 'only-on-failure' },
  projects: suites.map(({ dir, viewport }) => ({
    name: dir,
    testMatch: `${dir}/**/*.spec.ts`,
    use: { ...devices['Desktop Chrome'], ...(viewport ? { viewport } : {}) },
  })),
  webServer: process.env.PLAYWRIGHT_BASE_URL
    ? undefined
    : {
        command: `node node_modules/next/dist/bin/next dev -p ${port}`,
        url: `${baseURL}/sign-in`,
        reuseExistingServer: false,
        timeout: 120_000,
        env: {
          MOCK_WEBHOOK_SECRET: process.env.MOCK_WEBHOOK_SECRET ?? 'dev-webhook-secret',
          // Of the stand-in for Stripe that tests/payments/online.spec.ts starts.
          STRIPE_SECRET_KEY: 'sk_test_stand_in',
          STRIPE_WEBHOOK_SECRET: 'whsec_stand_in',
          STRIPE_API_BASE: `http://127.0.0.1:${port + 1000}`,
        },
      },
});
