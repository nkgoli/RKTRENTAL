import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { days, monthName, undoSamplePayments } from '../support/sample-lease';

/**
 * Tenant pay flow at phone width (390px) against the demo database.
 */
const prisma = new PrismaClient();
const alexLease = 'seed-lease-maple-11';
const alexTenant = 'seed-tenant-maple-11';
/** The sample tenant has paid every month but this one. */
const paidHere = { leaseId: alexLease, NOT: { id: { startsWith: 'seed-payment-' } } };
const rent = `${monthName(days.first(0))} rent`;
const lastRent = `${monthName(days.first(-1))} rent`;
const nextRent = `${monthName(days.first(1))} rent`;
test.use({ viewport: { width: 390, height: 844 } });
/** Undoes what was paid here, so that every test, and whatever runs next, finds the seeded rent. */
async function unpaid() {
  await prisma.autopaySetting.deleteMany({ where: { leaseId: alexLease, tenantId: alexTenant } });
  await prisma.paymentMethod.deleteMany({ where: { tenantId: alexTenant } });
  await undoSamplePayments();
}
test.beforeEach(unpaid);
test.afterAll(async () => {
  await unpaid();
  await prisma.$disconnect();
});
const tenantEmail = 'alex.rivera@email.com';
const tenantPassword = process.env.ROCKETRENTAL_DEMO_TENANT_PASSWORD ?? 'AlexDemo#2026';

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill(tenantEmail);
  await page.getByLabel('Password').fill(tenantPassword);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/home$/);
}

test('pay screen requires a tenant session', async ({ page }) => {
  await page.goto('/pay');
  await expect(page).toHaveURL(/\/sign-in/);
});

test('Alex Rivera pays $1,850 by card with the mock provider', async ({ page }) => {
  await signIn(page);
  // The dev server compiles /pay on first hit and can reset that first navigation.
  await page.goto('/pay').catch(() => page.goto('/pay'));
  await expect(page.getByRole('heading', { name: /Pay \w+ rent/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Amount due' })).toBeVisible();
  await expect(page.getByText('$1,850', { exact: true }).first()).toBeVisible();
  // Exactly one month is billed: the amount defaults to a single $1,850, never $3,700.
  await expect(page.getByRole('textbox', { name: 'Amount' })).toHaveValue('1850.00');
  await expect(page.getByRole('heading', { name: 'Recent receipts' })).toBeVisible();
  await expect(page.getByText(lastRent)).toBeVisible();
  await page.screenshot({ path: 'test-results/tenant-pay-screen.png', fullPage: true });

  // Card through the provider hosted field; the passed-on fee is shown before paying.
  await page.getByRole('radio', { name: /Card.+ fee \(2\.9%\)/ }).check();
  await page.getByRole('button', { name: /Pay \$/ }).click();
  await expect(
    page.getByRole('dialog', { name: 'Confirm payment' }).getByRole('button', { name: /^Pay \$/ }),
  ).toBeVisible();
  await page.screenshot({ path: 'test-results/tenant-pay-confirm.png', fullPage: true });
  await page
    .getByRole('dialog', { name: 'Confirm payment' })
    .getByRole('button', { name: /^Pay \$/ })
    .click();

  await expect(page.getByText('Payment received.')).toBeVisible();
  // Nothing older is due, so the next rent can be paid early.
  await expect(page.getByRole('heading', { name: `Pay ${nextRent}` })).toBeVisible();
  await expect(page.locator('.badge', { hasText: 'Paid' }).first()).toBeVisible();
  await page.screenshot({ path: 'test-results/tenant-pay-receipt.png', fullPage: true });
});

test('somebody who had autopay on is told once that it is gone', async ({ page }) => {
  await signIn(page);
  await page.goto('/pay');
  await page.getByRole('button', { name: 'Add a payment method' }).click();
  await page.getByRole('button', { name: /Add bank account/ }).click();
  await expect(page.getByText('Payment method added.')).toBeVisible();

  const { id, organizationId } = await prisma.paymentMethod.findFirstOrThrow({
    where: { tenantId: alexTenant },
  });
  await prisma.autopaySetting.create({
    data: {
      organizationId,
      leaseId: alexLease,
      tenantId: alexTenant,
      paymentMethodId: id,
      enabled: true,
    },
  });
  await page.goto('/pay');
  await expect(page.getByRole('switch')).toHaveCount(0);
  await expect(page.getByText('Autopay isn’t available.')).toBeVisible();
  await page.screenshot({ path: 'test-results/tenant-pay-autopay.png', fullPage: true });
  await page.getByRole('button', { name: 'Got it' }).click();
  await expect(page.getByText('Autopay isn’t available.')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Amount due' })).toBeVisible();
});

test('one native payment reaches its receipt and a retry cannot charge again', async ({ page }) => {
  await signIn(page);
  await page.goto('/pay');
  await page.getByRole('radio', { name: /^Card/ }).check();
  await page.getByRole('button', { name: /^Pay \$/ }).click();
  let posts = 0;
  let sent = '';
  page.on('request', (request) => {
    if (new URL(request.url()).pathname !== '/pay/submit') return;
    posts++;
    sent = request.postData() ?? '';
  });
  const prevented = await page
    .locator('form[action="/pay/submit"]')
    .evaluate((form: HTMLFormElement) => {
      const events: SubmitEvent[] = [];
      form.addEventListener('submit', (event) => events.push(event as SubmitEvent));
      const button = form.querySelector<HTMLButtonElement>('button[name="confirmPayment"]')!;
      form.requestSubmit(button);
      form.requestSubmit(button);
      return events.map((event) => event.defaultPrevented);
    });
  expect(prevented).toEqual([false, true]);
  await expect(page).toHaveURL(/notice=paid#payment-result$/);
  await expect(page.getByText('Payment received.')).toBeVisible();
  expect(await prisma.payment.count({ where: paidHere })).toBe(1);
  expect(posts).toBe(1);
  // The page asks for the next rent by now, which the same request once more must not pay.
  await expect(page.getByRole('heading', { name: `Pay ${nextRent}` })).toBeVisible();
  const retry = await page.request.post('/pay/submit', {
    headers: { Origin: new URL(page.url()).origin },
    form: Object.fromEntries(new URLSearchParams(sent)),
    maxRedirects: 0,
  });
  expect(retry.headers().location).toContain('notice=amount-changed');
  expect(await prisma.payment.count({ where: paidHere })).toBe(1);
  await page.screenshot({
    path: 'tests/tenant-pay/evidence/payment-receipt-after.png',
    fullPage: true,
  });
});

test('native failure returns visible focused feedback without charging or auto retry', async ({
  page,
}) => {
  await signIn(page);
  await page.goto('/pay');
  await page.getByRole('button', { name: /^Pay \$/ }).click();
  let posts = 0;
  await page.route('**/pay/submit', async (route) => {
    posts++;
    const body = new URLSearchParams(route.request().postData()!);
    body.set('leaseId', 'not-the-tenants-lease');
    await route.continue({ postData: body.toString() });
  });
  await page
    .getByRole('dialog', { name: 'Confirm payment' })
    .getByRole('button', { name: /^Pay \$/ })
    .click();
  await expect(page).toHaveURL(/notice=payment-failed#payment-result$/);
  await expect(page.locator('#payment-result').getByRole('alert')).toContainText(
    'Nothing was charged.',
  );
  await expect(page.locator('#payment-result')).toBeFocused();
  expect(posts).toBe(1);
  expect(await prisma.payment.count({ where: paidHere })).toBe(0);
  await expect(page.getByRole('button', { name: /^Pay \$/ })).toBeEnabled();
  await page.screenshot({
    path: 'tests/tenant-pay/evidence/payment-failure-after.png',
    fullPage: true,
  });
});

async function confirmPayment(page: Page) {
  await page.getByRole('button', { name: /^Pay \$/ }).click();
  await page
    .getByRole('dialog', { name: 'Confirm payment' })
    .getByRole('button', { name: /^Pay \$/ })
    .click();
}

/** Pays by bank, which is what the page starts with. */
async function sendFromBank(page: Page, amount: string) {
  await page.getByRole('textbox', { name: 'Amount' }).fill(amount);
  await confirmPayment(page);
}

test('a declined card can be followed by another one', async ({ page }) => {
  const { organizationId } = await prisma.lease.findUniqueOrThrow({ where: { id: alexLease } });
  await prisma.paymentMethod.create({
    data: {
      organizationId,
      tenantId: alexTenant,
      provider: 'mock',
      providerToken: 'tok_mock_declined_0002',
      type: 'card',
      last4: '0002',
    },
  });
  await signIn(page);
  await page.goto('/pay');
  await page.getByRole('radio', { name: /••••0002/ }).check();
  await confirmPayment(page);
  await expect(page).toHaveURL(/notice=card-declined#payment-result$/);
  await expect(page.locator('#payment-result').getByRole('alert')).toContainText(
    'Your card was declined. Nothing was charged.',
  );
  await expect(page.locator('#payment-result')).toBeFocused();
  await expect(page.getByRole('heading', { name: `Pay ${rent}` })).toBeVisible();
  await expect(page.locator('.badge', { hasText: 'Failed' })).toHaveCount(1);
  await page.screenshot({ path: 'test-results/tenant-pay-declined.png', fullPage: true });

  await page.getByRole('radio', { name: /••••4242/ }).check();
  await confirmPayment(page);
  await expect(page.getByText('Payment received.')).toBeVisible();
  const tries = await prisma.payment.findMany({ where: paidHere, orderBy: { createdAt: 'asc' } });
  expect(tries.map(({ amount, status }) => [Number(amount), status])).toEqual([
    [1850, 'FAILED'],
    [1850, 'SUCCEEDED'],
  ]);
});

test('partial ACH payment navigates directly to pending receipt feedback', async ({ page }) => {
  await signIn(page);
  await page.goto('/pay');
  await sendFromBank(page, '500.00');
  await expect(page).toHaveURL(/notice=pending#payment-result$/);
  await expect(page.getByText('Bank payment started.')).toBeVisible();
  await expect(page.locator('.badge', { hasText: 'Pending' })).toBeVisible();
  const payments = await prisma.payment.findMany({ where: paidHere });
  expect(payments).toHaveLength(1);
  expect(payments[0].status).toBe('PENDING');
  expect(Number(payments[0].amount)).toBe(500);
  await page.screenshot({
    path: 'tests/tenant-pay/evidence/payment-pending-after.png',
    fullPage: true,
  });
});

test('nobody is asked again for money that is on its way', async ({ page, context }) => {
  await signIn(page);
  await page.goto('/pay');
  // Another window that was opened before anything was paid.
  const old = await context.newPage();
  await old.goto('/pay');
  await expect(old.getByRole('button', { name: 'Pay $1,850' })).toBeVisible();
  await page.bringToFront();

  await sendFromBank(page, '500.00');
  await expect(page.getByText('Bank payment started.')).toBeVisible();
  const due = page.getByRole('region', { name: 'Amount due' });
  await expect(due.getByRole('term')).toHaveText([rent, 'On its way from the bank']);
  await expect(due.getByRole('definition')).toHaveText(['$1,850', '−$500']);
  await expect(due).toContainText('Total due$1,350');
  await expect(page.getByRole('textbox', { name: 'Amount' })).toHaveValue('1350.00');
  await page.goto('/home');
  const card = page.getByRole('region', { name: /Rent|Balance/ }).first();
  await expect(card).toContainText('$1,350');
  await expect(card).toContainText('$500 bank payment pending.');
  await card.getByRole('link', { name: 'Pay now' }).click();

  await sendFromBank(page, '1350.00');
  await expect(due).toContainText('$1,850 is on its way from the bank.');
  await expect(due.getByText('Pending', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: `Pay ${rent}` })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Amount' })).toHaveCount(0);
  // The sentence stays clear of the picture on a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  const [line, picture] = await Promise.all([
    due.getByText('is on its way').boundingBox(),
    due.locator('svg').boundingBox(),
  ]);
  expect(line!.x + line!.width).toBeLessThanOrEqual(picture!.x);
  await page.goto('/home');
  await expect(card).toContainText('On its way');
  await expect(card).toContainText('$1,850 bank payment pending.');
  await expect(card.getByRole('link', { name: 'Pay now' })).toHaveCount(0);

  await old.bringToFront();
  await sendFromBank(old, '1850.00');
  await expect(old.locator('#payment-result')).toContainText(
    'Nothing is left to pay. You weren’t charged.',
  );
  await expect(old.getByRole('textbox', { name: 'Amount' })).toHaveCount(0);
  const paid = await prisma.payment.findMany({ where: paidHere, orderBy: { createdAt: 'asc' } });
  expect(paid.map(({ amount, status }) => [Number(amount), status])).toEqual([
    [500, 'PENDING'],
    [1350, 'PENDING'],
  ]);
});
