import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { needsThrowawayDatabase } from '../throwaway-database';

// A bank payment that never got an answer: the tenant isn't asked for the money meanwhile, and a
// manager says how it ended. Runs against a throwaway seeded database only.
test.describe.configure({ timeout: 90_000 });

const db = connect();
const [organizationId, leaseId] = ['seed-rocket-rental', 'seed-lease-maple-11'];
const lost = { leaseId, providerReference: { startsWith: 'lost-' } };
const people = {
  manager: ['jordan.mills@rocketrental.example', 'JordanDemo#2026', /\/dashboard$/],
  tenant: ['alex.rivera@email.com', 'AlexDemo#2026', /\/home$/],
} as const;

async function signIn(page: Page, who: keyof typeof people) {
  const [email, password, landing] = people[who];
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(landing);
}
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
/** Ten days ago, and the bank has not been heard of since. */
const losePayment = (amount: string) =>
  db.payment.create({
    data: {
      organizationId,
      leaseId,
      amount,
      status: 'PENDING',
      providerReference: `lost-${amount}`,
      createdAt: new Date(Date.now() - 10 * 86_400_000),
    },
  });

test.beforeEach(async () => {
  needsThrowawayDatabase();
  await db.payment.deleteMany({ where: lost });
});
test.afterAll(async () => {
  await db.payment.deleteMany({ where: lost });
  await db.$disconnect();
});

for (const width of [1440, 390])
  test(`a manager settles a lost bank payment at ${width}px`, async ({ page, browser }) => {
    const viewport = { width, height: width === 390 ? 844 : 1000 };
    const portal = await browser.newPage({ viewport });
    await signIn(portal, 'tenant');
    const asks = async () => {
      await portal.goto('/pay');
      return portal.getByRole('button', { name: /^Pay \$/ }).textContent();
    };
    const before = await asks();
    await losePayment('41.00');
    expect(await asks()).not.toBe(before);

    await page.setViewportSize(viewport);
    await signIn(page, 'manager');
    await page.goto(`/leases/${leaseId}?tab=payments`);
    const balance = page.getByTestId('balance');
    const owed = await balance.textContent();
    // What needs an answer is in view without opening anything.
    const row = page.getByRole('listitem').filter({ hasText: '$41.00' });
    await expect(row).toContainText('No answer from the bank');
    await row.getByRole('button', { name: /^Settle/ }).click();
    const question = page.getByRole('dialog', { name: 'Did this payment arrive?' });
    await expect(question).toContainText('$41.00');
    expect(await fits(page)).toBe(true);
    await question.getByRole('button', { name: 'Not received' }).click();
    await expect(page.getByText('Payment marked as not received', { exact: true })).toBeVisible();
    await expect(question).toHaveCount(0);
    await expect(balance).toHaveText(owed!);
    // The tenant can pay it again.
    expect(await asks()).toBe(before);

    await losePayment('42.00');
    await page.reload();
    const second = page.getByRole('listitem').filter({ hasText: '$42.00' });
    await second.getByRole('button', { name: /^Settle/ }).click();
    await question.getByRole('button', { name: 'Received', exact: true }).click();
    await expect(page.getByText('Payment marked as received', { exact: true })).toBeVisible();
    await expect(balance).not.toHaveText(owed!);
    // Whoever pressed the wrong button takes it back.
    await second.getByRole('button', { name: /^More about/ }).click();
    await second.getByRole('button', { name: 'Mark as not received' }).click();
    await expect(question.getByRole('button', { name: 'Received', exact: true })).toHaveCount(0);
    await question.getByRole('button', { name: 'Not received' }).click();
    await expect(question).toHaveCount(0);
    await expect(balance).toHaveText(owed!);
    await expect(second).toContainText('Failed');

    // The lease keeps who said so.
    await page.goto(`/leases/${leaseId}?tab=activity`);
    for (const text of [
      /^Payment marked as received: \$42\.00/,
      /^Payment marked as not received: \$41\.00/,
    ])
      await expect(page.getByRole('listitem').filter({ hasText: text }).first()).toContainText(
        'Jordan Mills',
      );
    await portal.close();
  });
