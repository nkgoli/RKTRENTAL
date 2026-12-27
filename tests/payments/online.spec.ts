import { randomUUID } from 'node:crypto';
import { expect, test, type Browser, type Page } from '@playwright/test';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { changePaymentSettings } from '../../src/lib/payments/settings';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';
import { days, monthName } from '../support/sample-lease';
import { startStripe } from '../support/stripe';

/**
 * Rent through Stripe, from the landlord's first click to the money back. The server under test asks a
 * stand-in, a thousand ports above its own (`STRIPE_API_BASE` in `scripts/e2e.mjs`), and hears from it.
 */

const client = connect();
let stripe: Awaited<ReturnType<typeof startStripe>>;
test.beforeAll(async ({}, { project }) => {
  const { origin, port } = new URL(project.use.baseURL!);
  stripe = await startStripe({
    port: Number(port) + 1000,
    reportTo: `${origin}/api/webhooks/stripe`,
  });
});
test.afterAll(async () => {
  await stripe.close();
  await client.$disconnect();
});

/** A landlord with a tenant who owes last month's rent and this month's, and can sign in. */
async function rented() {
  const { organizationId, email, late } = await office(client);
  await changePaymentSettings(organizationId, { passProcessingFees: false }, client);
  const login = `dana-${randomUUID()}@example.test`;
  const { id: userId } = await client.user.create({
    data: {
      organizationId,
      name: 'Dana Das',
      role: 'TENANT',
      email: login,
      passwordHash: await hashPassword(PASSWORD),
    },
  });
  await client.tenant.update({ where: { id: late.tenantId }, data: { userId, email: login } });
  return { organizationId, manager: email, tenant: login };
}
const phone = async (browser: Browser, email: string, path: string) => {
  const page = await (
    await browser.newContext({ viewport: { width: 390, height: 844 } })
  ).newPage();
  await signInTo(page, path, email, PASSWORD);
  return page;
};
const online = (page: Page) => page.getByRole('listitem').filter({ hasText: /^Online payments/ });
const receipt = (page: Page) =>
  page.getByRole('region', { name: 'Receipts' }).getByRole('listitem').first();
/** Good to read for everybody, on a computer and on a phone. */
async function looks(page: Page) {
  const size = page.viewportSize()!;
  for (const width of new Set([size.width, 390])) {
    await page.setViewportSize({ width, height: 844 });
    await fits(page);
    await seen(page);
  }
  await page.setViewportSize(size);
}
/** Pays what is asked for with the one that is chosen. */
async function pay(page: Page, amount: string) {
  await page.getByRole('button', { name: `Pay ${amount}`, exact: true }).click();
  const review = page.getByRole('dialog', { name: 'Confirm payment' });
  await seen(page);
  await review.getByRole('button', { name: `Pay ${amount}`, exact: true }).click();
  await expect(page.getByText(`Payment of ${amount} submitted`, { exact: true })).toBeVisible();
}

/** Gives Dana's last payment back from the rent roll, or a part of what is left of it. */
async function refund(page: Page, left: string, says: string, amount?: string) {
  await page.goto('/payments');
  const row = page.getByRole('row').filter({ hasText: 'Dana Das' });
  await row.getByRole('button', { name: 'Actions for Dana Das' }).click();
  await row.getByRole('link', { name: 'Refund', exact: true }).click();
  const asked = page.getByRole('dialog', { name: 'Refund payment' });
  await expect(asked.getByRole('radio', { name: 'Online' })).toBeChecked();
  await expect(asked.getByLabel('Amount')).toHaveValue(left);
  if (amount) await asked.getByLabel('Amount').fill(amount);
  await expect(asked).toContainText(says);
  await seen(page);
  await asked.getByRole('button', { name: 'Send refund' }).click();
  await expect(page.getByText('Refund sent', { exact: true })).toBeVisible();
}

test('a landlord opens an account, a tenant pays into it, and gets money back', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { organizationId, manager, tenant } = await rented();
  await signInTo(page, '/payments/settings', manager, PASSWORD);
  await expect(online(page)).toContainText('by bank or card, into your own Stripe account');
  await looks(page);

  // Stripe asks who they are, and they put it off.
  await online(page).getByRole('button', { name: 'Set up' }).click();
  await expect(page.getByRole('heading', { name: 'Your details' })).toBeVisible();
  await page.getByRole('link', { name: 'Later' }).click();
  await expect(page).toHaveURL(/\/payments\/settings$/);
  await expect(online(page)).toContainText('Stripe needs your details');
  await looks(page);
  await page.goto('/dashboard');
  const task = page.getByRole('listitem').filter({ hasText: 'Stripe needs your details' });
  await task.getByRole('link', { name: 'Open' }).click();
  await expect(page).toHaveURL(/\/payments\/settings$/);
  await online(page).getByRole('link', { name: 'Continue' }).click();
  await page.getByRole('link', { name: 'Finish' }).click();
  await expect(page).toHaveURL(/\/payments\/settings$/);
  await expect(online(page)).toContainText('by bank or card · test mode');
  await expect(online(page).getByRole('switch')).toBeChecked();
  await looks(page);

  // The tenant adds a bank account on Stripe's page and pays both months with it.
  const { accountId } = await client.paymentAccount.findFirstOrThrow({ where: { organizationId } });
  const theirs = stripe.accounts.get(accountId)!;
  const home = await phone(browser, tenant, '/pay');
  await looks(home);
  await home.getByRole('link', { name: 'Add a bank account' }).click();
  await home.getByRole('link', { name: 'Test Bank 6789' }).click();
  await expect(home.getByText('Payment method added.')).toBeVisible();
  await expect(home.getByRole('radio', { name: /^Bank transfer/ })).toBeChecked();
  await pay(home, '$3,700');
  await expect(receipt(home)).toContainText('On its way');
  await looks(home);
  const [intent] = theirs.intents.values();
  expect(intent).toMatchObject({ amount: 370_000, status: 'processing' });

  // Days later the bank says that the money is there.
  await stripe.settle(accountId, intent.id);
  await home.reload();
  await expect(receipt(home)).toContainText('$3,700');
  await expect(receipt(home)).not.toContainText('On its way');

  // The landlord gives it back from the rent roll, first a part of it, and Stripe is told so.
  await refund(page, '3,700.00', 'Leaves $500.00 open', '500');
  await home.reload();
  await expect(receipt(home)).toContainText('$3,700');
  await expect(home.getByRole('region', { name: 'Receipts' })).toContainText('−$500');
  await looks(home);
  await refund(page, '3,200.00', 'Leaves $3,700.00 open');
  expect(theirs.refunds).toEqual([
    expect.objectContaining({ payment_intent: intent.id, amount: 50_000 }),
    expect.objectContaining({ payment_intent: intent.id, amount: 320_000 }),
  ]);
  await home.reload();
  for (const month of [days.first(-1), days.first(0)])
    await expect(home.getByRole('region', { name: 'Balance' })).toContainText(
      `${monthName(month)} rent`,
    );

  // Off again: nobody can pay, and nothing that was paid changes.
  await page.goto('/payments/settings');
  await online(page).getByRole('switch').click();
  const asked = page.getByRole('dialog', { name: 'Turn off online payments?' });
  await seen(page);
  await asked.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByText('Online payments are off')).toBeVisible();
  await home.reload();
  await expect(home.getByRole('textbox', { name: 'Amount' })).toHaveCount(0);
  await expect(home.getByRole('link', { name: /^Add a/ })).toHaveCount(0);
  await looks(home);
  await home.context().close();
});

test('a credit card costs more once the landlord says so, and a refund gives that back', async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const { organizationId, manager, tenant } = await rented();
  await signInTo(page, '/payments/settings', manager, PASSWORD);
  await online(page).getByRole('button', { name: 'Set up' }).click();
  await page.getByRole('link', { name: 'Finish' }).click();
  const fee = page.getByRole('switch', { name: 'Tenants pay the card fee' });
  await expect(fee).not.toBeChecked();
  await fee.click();
  const asked = page.getByRole('dialog', { name: 'Let tenants pay the card fee?' });
  await expect(asked).toContainText('Visa asks for 30 days’ notice');
  await seen(page);
  await asked.getByRole('button', { name: 'Turn on' }).click();
  await expect(page.getByText('Tenants pay the card fee', { exact: true })).toHaveCount(2);
  await expect(fee).toBeChecked();

  const { accountId } = await client.paymentAccount.findFirstOrThrow({ where: { organizationId } });
  const theirs = stripe.accounts.get(accountId)!;
  const home = await phone(browser, tenant, '/pay');
  const card = home.getByRole('link', { name: 'Add a card' });
  await expect(card).toContainText('No fee for debit, 2.9% for credit');
  await card.click();
  await home.getByRole('link', { name: 'visa 5556' }).click();
  await expect(home.getByText('Payment method added.')).toBeVisible();
  await expect(home.getByRole('radio', { name: /^Debit card/ })).toBeChecked();
  await expect(home.getByRole('button', { name: 'Pay $3,700', exact: true })).toBeVisible();
  await card.click();
  await home.getByRole('link', { name: 'visa 4242' }).click();
  await expect(home.getByRole('radio', { name: /^Credit card.+ fee \(2\.9%\)/ })).toBeChecked();
  await looks(home);
  await pay(home, '$3,807.30');
  await expect(receipt(home)).toContainText('$3,700');
  await expect(receipt(home)).toContainText('$107.30 card fee');
  await looks(home);
  const [intent] = theirs.intents.values();
  expect(intent).toMatchObject({ amount: 380_730, status: 'succeeded' });

  await refund(page, '3,700.00', 'Plus $107.30 card fee · Leaves $3,700.00 open');
  expect(theirs.refunds).toEqual([
    expect.objectContaining({ payment_intent: intent.id, amount: 380_730 }),
  ]);

  // Without cards there is no fee to speak of, and the saved ones can't be used.
  await page.goto('/payments/settings');
  await page.getByRole('switch', { name: 'Cards' }).click();
  await expect(page.getByText('Cards are off')).toBeVisible();
  await expect(online(page)).toContainText('by bank · test mode');
  await expect(fee).toHaveCount(0);
  await looks(page);
  await home.reload();
  await expect(home.getByRole('link', { name: 'Add a bank account' })).toBeVisible();
  await expect(home.getByRole('radio', { name: /card/i })).toHaveCount(0);
  await looks(home);
  await home.context().close();
});
