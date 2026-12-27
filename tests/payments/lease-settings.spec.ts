import { expect, test, type Page } from '@playwright/test';
import { setAutopay } from '../../src/lib/autopay/settings';
import { connect } from '../../src/lib/db/connect';
import { MockPaymentsProvider } from '../../src/lib/providers/mock';
import { savedMethod } from '../db/landlord';
import { fits, seen, signInTo } from '../lease-create/editor';
import { day, dueOn, PASSWORD, rented, round, since } from './landlord';

/** What can be otherwise for one lease than for all the others, and a tenant's autopay. */

const client = connect();
test.afterAll(() => client.$disconnect());

/** The rent of a lease that began a while ago is late, and nobody has charged a fee for it. */
const late = () => rented(client, dueOn(-9, -10, -11, -12));
const settings = (page: Page) => page.getByRole('list', { name: 'Settings for this lease' });
const setting = (page: Page, name: string) =>
  settings(page)
    .getByRole('listitem')
    .filter({ has: page.getByText(name, { exact: true }) });
/** A page of its own, once it reacts: a press would be lost before that. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}
/** The app says that it is done, and is told that this was read. */
async function told(page: Page, words: string) {
  const toast = page.getByRole('status').filter({ hasText: words });
  await toast.getByRole('button', { name: 'Dismiss' }).click();
  await expect(toast).toHaveCount(0);
}

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`a lease of its own kind at ${width}px`, () => {
    test.use({ viewport: { width, height } });
    test.describe.configure({ timeout: 60_000 });

    test('gets no late fees by itself', async ({ page }) => {
      const { organizationId, leaseId, manager } = await late();
      await since(client, organizationId, day(-30));
      const payments = `/leases/${leaseId}?tab=payments`;
      await signInTo(page, payments, manager, PASSWORD);
      const fees = page.getByRole('switch', { name: 'Automatic late fees' });
      await expect(setting(page, 'Automatic late fees')).toContainText('$75 after 3 days of grace');
      await expect(fees).toBeChecked();
      await check(page);
      await fees.click();
      await told(page, 'Automatic late fees are off for this lease');
      const owes = async () => {
        await round(page);
        await open(page, payments);
        return page.getByTestId('balance').textContent();
      };
      expect(await owes()).toBe('$1,850.00');
      await expect(fees).not.toBeChecked();

      // The list of all leases says so, and leads back here.
      await open(page, '/payments/settings');
      await expect(page.getByText('Not automatic')).toBeVisible();
      await check(page);
      await page.getByRole('link', { name: 'Tess Tenant' }).click();
      await expect(page).toHaveURL((url) => `${url.pathname}${url.search}` === payments);
      await fees.click();
      await told(page, 'Automatic late fees are on for this lease');
      // Rent that was late already when it was turned on is left to the manager.
      expect(await owes()).toBe('$1,850.00');
      await expect(fees).toBeChecked();
      await open(page, `/leases/${leaseId}?tab=activity`);
      for (const turned of ['off', 'on'])
        await expect(
          page.getByRole('listitem').filter({ hasText: `Automatic late fees turned ${turned}` }),
        ).toContainText('Morgan Manager');
    });

    test('goes without online payments, and a manager turns the autopay off', async ({
      page,
      browser,
    }) => {
      const { organizationId, leaseId, unitId, tenantId, manager, tenant } = await late();
      const bank = { last4: '6789' };
      await setAutopay(
        { organizationId, tenantId, name: 'Tess Tenant' },
        {
          ...{ unitId, daysBefore: 0, shareCents: null, rentCents: 185_000 },
          paymentMethodId: await savedMethod(client, { organizationId, tenantId }, bank),
        },
        { client, provider: new MockPaymentsProvider() },
      );
      await signInTo(page, `/leases/${leaseId}?tab=payments`, manager, PASSWORD);
      const context = await browser.newContext({ viewport: { width, height } });
      const theirs = await context.newPage();
      await signInTo(theirs, '/pay', tenant, PASSWORD);
      const autopay = theirs.getByRole('region', { name: 'Autopay' });
      await expect(autopay).toContainText('On the due day');
      const pay = theirs.getByRole('button', { name: /^Pay \$/ });
      await expect(pay).toBeVisible();

      const online = page.getByRole('switch', { name: 'Online payments' });
      await expect(setting(page, 'Autopay')).toContainText(/\$1,850 on [A-Z][a-z]{2} \d/);
      await online.click();
      const question = page.getByRole('dialog', {
        name: 'Turn off online payments for this lease?',
      });
      await expect(question).toContainText('Tess can’t pay online any more. Autopay pauses.');
      await check(page);
      await question.getByRole('button', { name: 'Turn off' }).click();
      await told(page, 'Online payments are off for this lease');
      await expect(setting(page, 'Autopay')).toContainText('Paused');

      // Whoever wants to pay is told whom to ask, and what is on can still be turned off.
      const OFF = 'Online payments are off. Ask your property manager how to pay.';
      await open(theirs, '/pay');
      await expect(theirs.getByText(OFF)).toBeVisible();
      await expect(pay).toHaveCount(0);
      await expect(autopay).toContainText('Paused');
      await check(theirs);
      await autopay.getByRole('link', { name: 'Change autopay' }).click();
      await expect(theirs.getByRole('region', { name: 'Paused' })).toContainText(OFF);
      await expect(theirs.getByRole('button', { name: 'Turn off' })).toBeVisible();
      await expect(theirs.getByRole('button', { name: 'Save' })).toHaveCount(0);
      await check(theirs);

      await open(page, `/leases/${leaseId}/ledger`);
      await expect(page.getByText('No online payments')).toBeVisible();
      await expect(online).not.toBeChecked();
      await online.click();
      await told(page, 'Online payments are on for this lease');
      await expect(page.getByText('No online payments')).toHaveCount(0);
      await expect(setting(page, 'Autopay')).toContainText('$1,850 on');
      await check(page);
      await open(theirs, '/pay/autopay');
      await expect(theirs.getByRole('button', { name: 'Save' })).toBeEnabled();

      // Off for good: only whoever pays can turn it on again.
      await open(page, `/tenants/${tenantId}`);
      const stop = page.getByRole('button', { name: 'Turn off Tess’s autopay' });
      await stop.click();
      const sure = page.getByRole('dialog', { name: 'Turn off Tess’s autopay?' });
      await expect(sure).toContainText('Tess gets an email. Only Tess can turn it on again.');
      await check(page);
      await sure.getByRole('button', { name: 'Turn off' }).click();
      await told(page, 'Autopay turned off');
      await expect(stop).toHaveCount(0);
      await open(theirs, '/pay');
      await expect(autopay.getByRole('link', { name: 'Set up autopay' })).toBeVisible();
      const mail = { organizationId, recipient: tenant, subject: { startsWith: 'Autopay is off' } };
      await expect
        .poll(async () => (await client.emailDelivery.findFirst({ where: mail }))?.body)
        .toContain('turned it off. From now on, you pay your rent yourself.');
      await context.close();
    });
  });
