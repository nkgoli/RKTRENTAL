import { PrismaClient } from '@prisma/client';
import { expect, test, type Page } from '@playwright/test';
import { fits, seen, signInTo } from '../lease-create/editor';
import { days, monthName, undoSamplePayments } from '../support/sample-lease';

/**
 * Tenant pay flow at phone width (390px) against the demo database.
 */
const prisma = new PrismaClient();
const alexLease = 'seed-lease-maple-11';
const alexTenant = 'seed-tenant-maple-11';
/** The sample tenant has paid every month but this one. */
const paidHere = { leaseId: alexLease, NOT: { id: { startsWith: 'seed-payment-' } } };
const month = monthName(days.first(0));
const rent = `${month} rent`;
const lastRent = `${monthName(days.first(-1))} rent`;
const nextRent = `${monthName(days.first(1))} rent`;
test.use({ viewport: { width: 390, height: 844 } });
/** Undoes what was paid here, so that every test, and whatever runs next, finds the seeded rent. */
async function unpaid() {
  await undoSamplePayments();
  await prisma.autopay.deleteMany({ where: { tenantId: alexTenant } });
  await prisma.paymentMethod.deleteMany({
    where: { tenantId: alexTenant, NOT: { id: { startsWith: 'seed-method-' } } },
  });
  await prisma.paymentMethod.updateMany({
    where: { tenantId: alexTenant },
    data: { problem: null, removedAt: null },
  });
  await prisma.emailDelivery.deleteMany({ where: { kind: 'AUTOPAY', recipient: tenantEmail } });
}
test.beforeEach(unpaid);
test.afterAll(async () => {
  await unpaid();
  await prisma.$disconnect();
});
const tenantEmail = 'alex.rivera@email.com';
const tenantPassword = process.env.ROCKETRENTAL_DEMO_TENANT_PASSWORD ?? 'AlexDemo#2026';

const part = (page: Page, name: string | RegExp) =>
  page.getByRole('region', { name, exact: typeof name === 'string' });
const receipts = (page: Page) => part(page, 'Receipts').getByRole('listitem');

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
  await expect(part(page, rent)).toContainText('$1,850');
  // Exactly one month is billed: the amount defaults to a single $1,850, never $3,700.
  await expect(page.getByRole('textbox', { name: 'Amount' })).toHaveValue('1850.00');
  await expect(receipts(page).first()).toContainText(lastRent);
  await page.screenshot({ path: 'test-results/tenant-pay-screen.png', fullPage: true });

  // The passed-on fee is shown before paying.
  await page.getByRole('radio', { name: /^Credit card.+ fee \(2\.9%\)/ }).check();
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
  await expect(part(page, nextRent)).toContainText('$1,850');
  await expect(receipts(page).first()).toContainText(rent);
  await expect(receipts(page).first()).toContainText('$1,850');
  await page.screenshot({ path: 'test-results/tenant-pay-receipt.png', fullPage: true });
  await page.goto('/home');
  await expect(part(page, `${month} is paid`)).toContainText('Next: $1,850 on');
});

test('autopay is turned on, changed and turned off', async ({ page, browser }) => {
  // Without rent that is due by now, it has nothing to take at once, whatever day it is.
  const { organizationId } = await prisma.lease.findUniqueOrThrow({ where: { id: alexLease } });
  await prisma.payment.create({
    data: { organizationId, leaseId: alexLease, amount: '1850.00', status: 'SUCCEEDED' },
  });
  const dueDay = `${monthName(days.first(1))} 1`;
  const autopay = part(page, 'Autopay');
  const mails = () =>
    prisma.emailDelivery
      .findMany({ where: { kind: 'AUTOPAY', recipient: tenantEmail }, orderBy: { sentAt: 'asc' } })
      .then((rows) => rows.map(({ subject }) => subject.replace(/ for .*/, '')));

  await signIn(page);
  await page.goto('/pay');
  await expect(part(page, nextRent)).toContainText('$1,850');
  await expect(autopay).toContainText('Off');
  await autopay.getByRole('link', { name: 'Set up autopay' }).click();
  await expect(page).toHaveURL(/\/pay\/autopay\?home=/);
  // Alex lives alone, so there is nobody to share the rent with.
  await expect(page.getByText('How much?')).toHaveCount(0);
  await expect(page.getByRole('radio', { name: /^Bank transfer/ })).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Due day' })).toBeChecked();
  await expect(page.getByText('First payment')).toBeVisible();
  await expect(page.locator('dd', { hasText: '$1,850' })).toContainText(`$1,850 on ${dueDay}`);
  await expect(page.getByText(/^You let .+ take your rent from your bank account/)).toBeVisible();
  await page.getByRole('button', { name: 'Turn on autopay' }).click();

  await expect(page.getByText('Autopay is on.')).toBeVisible();
  await expect(part(page, `${month} is paid`)).toContainText(`Autopay: $1,850 on ${dueDay}`);
  await expect(autopay).toContainText('On the due day');
  await expect(page.getByRole('button', { name: /^Pay \$/ })).toHaveCount(0);
  await page.goto('/home');
  await expect(part(page, `${month} is paid`)).toContainText(`Autopay: $1,850 on ${dueDay}`);

  // Whoever wants to pay sooner still can.
  await page.goto('/pay');
  await page.getByRole('link', { name: 'Pay now' }).click();
  await expect(page.getByRole('textbox', { name: 'Amount' })).toHaveValue('1850.00');

  await autopay.getByRole('link', { name: 'Change autopay' }).click();
  await page.getByRole('radio', { name: /^Credit card.+ fee/ }).check();
  await expect(page.getByText('with the $53.65 card fee')).toBeVisible();
  await expect(page.getByText(/from your card ••••4242 each month/)).toBeVisible();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Autopay saved.')).toBeVisible();
  await expect(autopay).toContainText('Card ••••4242');

  // The manager sees when it pays, beside the home and on the tenant's page.
  const desk = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const office = await desk.newPage();
  const next = new RegExp(`\\$1,850 on ${dueDay.slice(0, 3)} 1`);
  await signInTo(office, '/properties?home=seed-unit-maple-11');
  await expect(office.getByRole('complementary').getByText(next)).toBeVisible();
  await office.goto(`/tenants/${alexTenant}`);
  await expect(office.locator('dt', { hasText: /^Autopay$/ }).locator('+ dd')).toHaveText(next);
  await desk.close();

  await autopay.getByRole('link', { name: 'Change autopay' }).click();
  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByText('Autopay is off.')).toBeVisible();
  await expect(autopay).toContainText('Off');
  await expect(part(page, nextRent)).toContainText('$1,850');
  // Each step is in an email of its own, for them to keep.
  await expect.poll(mails).toEqual(['Autopay is on', 'Autopay changed', 'Autopay is off']);
});

test('one native payment reaches its receipt and a retry cannot charge again', async ({ page }) => {
  await signIn(page);
  await page.goto('/pay');
  await page.getByRole('radio', { name: /^Credit card/ }).check();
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
  await expect(page.getByText('Payment received.')).toBeVisible();
  expect(await prisma.payment.count({ where: paidHere })).toBe(1);
  expect(posts).toBe(1);
  // The page asks for the next rent by now, which the same request once more must not pay.
  await expect(part(page, nextRent)).toBeVisible();
  const retry = await page.request.post('/pay/submit', {
    headers: { Origin: new URL(page.url()).origin },
    form: Object.fromEntries(new URLSearchParams(sent)),
    maxRedirects: 0,
  });
  expect(retry.headers().location).toContain('notice=amount-changed');
  expect(await prisma.payment.count({ where: paidHere })).toBe(1);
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
  await expect(page.locator('#payment-result').getByRole('alert')).toContainText(
    'Nothing was charged.',
  );
  await expect(page.locator('#payment-result')).toBeFocused();
  expect(posts).toBe(1);
  expect(await prisma.payment.count({ where: paidHere })).toBe(0);
  await expect(page.getByRole('button', { name: /^Pay \$/ })).toBeEnabled();
  await page.screenshot({ path: 'test-results/tenant-pay-failed.png', fullPage: true });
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

/** Adds what the test payments have with these digits, from a page that leads to it. */
async function add(page: Page, what: 'bank account' | 'card', digits: string) {
  await page.getByRole('link', { name: new RegExp(`^Add a ${what}`) }).click();
  await expect(part(page, `Add a ${what}`)).toContainText('Test payments');
  await page.getByRole('link', { name: `••••${digits}` }).click();
  await expect(page.getByText('Payment method added.')).toBeVisible();
}

test('a bank account is added, paid with and removed', async ({ page }) => {
  await prisma.paymentMethod.updateMany({
    where: { tenantId: alexTenant },
    data: { removedAt: new Date() },
  });
  await signIn(page);
  await page.goto('/pay');
  // There is something to pay with first, then something to send.
  await expect(part(page, rent)).toContainText('$1,850');
  await expect(part(page, 'Pay with')).toContainText('Add a cardNo fee for debit, 2.9% for credit');
  await expect(page.getByRole('textbox', { name: 'Amount' })).toHaveCount(0);
  await seen(page);
  await fits(page);
  await page.screenshot({ path: 'test-results/tenant-pay-no-method.png', fullPage: true });

  await add(page, 'bank account', '6789');
  await expect(page).toHaveURL(/\/pay\?method=[^&]+$/);
  await expect(page.getByRole('radio', { name: /^Bank transfer.+••••6789/ })).toBeChecked();
  await sendFromBank(page, '500.00');
  await expect(page.getByText('Bank payment started.')).toBeVisible();

  await page.getByRole('link', { name: 'Edit payment methods' }).click();
  const saved = part(page, 'Payment methods').getByRole('listitem');
  await expect(saved).toHaveCount(1);
  await expect(saved).toContainText('Bank transfer (ACH)••••6789');
  await saved.getByRole('button', { name: /^Remove/ }).click();
  const sure = page.getByRole('dialog', { name: 'Remove this payment method?' });
  await expect(sure.getByRole('button', { name: 'Keep' })).toBeFocused();
  await sure.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('Payment method removed.')).toBeVisible();
  await expect(saved).toHaveCount(0);
  // What it has paid is still on its way.
  await page.goto('/pay');
  await expect(receipts(page).first()).toContainText('On its way $500');
  await expect(page.getByRole('radio')).toHaveCount(0);
});

test('a declined card can be followed by another one', async ({ page }) => {
  await signIn(page);
  await page.goto('/pay');
  await add(page, 'card', '0002');
  await expect(page.getByRole('radio', { name: /••••0002/ })).toBeChecked();
  await confirmPayment(page);
  await expect(page.locator('#payment-result').getByRole('alert')).toContainText(
    'The payment didn’t go through: declined by the bank. Nothing was charged.',
  );
  await expect(page.locator('#payment-result')).toBeFocused();
  await expect(part(page, rent)).toContainText('$1,850');
  await expect(receipts(page).filter({ hasText: 'Failed' })).toContainText('Declined by the bank');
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
  await expect(page.getByText('Bank payment started.')).toBeVisible();
  await expect(receipts(page).first()).toContainText('On its way $500');
  const payments = await prisma.payment.findMany({ where: paidHere });
  expect(payments).toHaveLength(1);
  expect(payments[0].status).toBe('PENDING');
  expect(Number(payments[0].amount)).toBe(500);
  await page.screenshot({ path: 'test-results/tenant-pay-pending.png', fullPage: true });

  // It is said once: a phone loads the page again by itself.
  await expect(page).toHaveURL(/\/pay#payment-result$/);
  await page.reload();
  await expect(receipts(page).first()).toContainText('On its way $500');
  await expect(page.getByRole('button', { name: /^Pay \$/ })).toBeEnabled();
  await expect(page.getByText('Bank payment started.')).toHaveCount(0);
  await expect(page.getByText(/^Payment of .+ submitted$/)).toHaveCount(0);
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
  const due = part(page, rent);
  await expect(due.getByText('$1,350', { exact: true })).toBeVisible();
  await expect(due.getByRole('term')).toHaveText([rent, 'On its way']);
  await expect(due.getByRole('definition')).toHaveText(['$1,850', '−$500']);
  await expect(page.getByRole('textbox', { name: 'Amount' })).toHaveValue('1350.00');
  await page.goto('/home');
  const open = part(page, new RegExp(`^${month} is (due|late)$`));
  await expect(open).toContainText('$1,350');
  await expect(open).toContainText('$500 is on its way');
  await open.getByRole('link', { name: `Pay ${month}` }).click();

  await sendFromBank(page, '1350.00');
  // All of it is, so there is nothing to pay on either page.
  const sent = part(page, `${month} is on its way`);
  await expect(sent).toContainText('$1,850 from your bank');
  await expect(page.getByRole('textbox', { name: 'Amount' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Pay \$/ })).toHaveCount(0);
  await page.goto('/home');
  await expect(sent).toContainText('$1,850 from your bank');
  await expect(sent.getByRole('link')).toHaveCount(0);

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
