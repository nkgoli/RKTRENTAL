import { expect, test, type Page } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';
import { inputDate, shortDate } from '../support/sample-lease';

// What becomes of a check later: some of it goes back, it never clears, or it was for somebody else.
const client = connect();
test.afterAll(() => client.$disconnect());

const said = (page: Page, words: string) =>
  expect(page.getByText(words, { exact: true })).toBeVisible();

for (const [width, height] of [
  [1440, 1000],
  [390, 844],
])
  test(`a check is refunded in part, returned and moved at ${width}px`, async ({ browser }) => {
    const { organizationId, email, paid, late } = await office(client);
    // Somebody who pays more than the rent, on a day when that can have been in every zone.
    const paidOn = new Date(Date.now() - 3 * 86_400_000);
    paidOn.setUTCHours(0, 0, 0, 0);
    const { id } = await client.payment.create({
      data: {
        ...{ organizationId, leaseId: paid.id, status: 'SUCCEEDED', amount: '200.00' },
        ...{ paidAt: paidOn, paidWith: 'CHECK', checkNumber: '1042' },
        providerReference: `manual:${paid.id}:check`,
      },
    });
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    await signInTo(page, `/leases/${paid.id}?tab=payments`, email, PASSWORD);
    /** What the ledger says is open, or paid too much. */
    const balance = page.getByTestId('balance').locator('..');
    await expect(balance).toHaveText('Credit on account$200.00');

    const history = page.getByRole('list', { name: /^Payments on/ });
    const check = history.getByRole('listitem').filter({ hasText: 'Check 1042' });
    const dialog = page.getByRole('dialog');
    const menu = check.getByRole('button', { name: `More about Check 1042, ${shortDate(paidOn)}` });
    const choose = async (entry: string) => {
      if (!(await history.isVisible())) await page.getByText(/^Payment history/).click();
      await menu.click();
      await check.getByRole('button', { name: entry, exact: true }).click();
      await expect(dialog).toBeVisible();
      await seen(page);
      await fits(page);
    };

    // A part of it goes back in cash.
    await choose('Refund');
    await expect(dialog.getByLabel('Amount')).toHaveValue('200.00');
    await dialog.getByLabel('Amount').fill('50');
    await expect(dialog).toContainText('Leaves $150.00 credit');
    await dialog.getByRole('button', { name: 'Record refund' }).click();
    await expect(dialog.getByText('Choose how it was paid.')).toBeVisible();
    await dialog.getByRole('radio', { name: 'Cash', exact: true }).check();
    await dialog.getByLabel(/^Note/).fill('Paid twice');
    await dialog.getByRole('button', { name: 'Record refund' }).click();
    await said(page, 'Refund recorded');
    await expect(dialog).toHaveCount(0);
    await expect(menu).toBeFocused();
    await expect(balance).toHaveText('Credit on account$150.00');
    await expect(check).toContainText('Paid twice');
    await expect(check).toContainText('−$50.00');
    await expect(check).toContainText('$200.00');

    // It was more, and then it never was.
    const edit = check.getByRole('button', { name: /^Edit refund, / });
    await edit.click();
    await expect(dialog.getByLabel('Amount')).toHaveValue('50.00');
    await dialog.getByLabel('Amount').fill('250');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog.getByText('There is only $200.00 of it left.')).toBeVisible();
    await dialog.getByLabel('Amount').fill('60');
    await dialog.getByRole('button', { name: 'Save' }).click();
    await said(page, 'Refund saved');
    await expect(balance).toHaveText('Credit on account$140.00');
    await expect(edit).toBeFocused();
    await seen(page);
    await edit.click();
    await dialog.getByRole('button', { name: 'Remove' }).click();
    await page
      .getByRole('dialog', { name: 'Remove this refund?' })
      .getByRole('button', { name: 'Remove' })
      .click();
    await said(page, 'Refund removed');
    await expect(edit).toHaveCount(0);
    await expect(balance).toHaveText('Credit on account$200.00');

    // The bank sends the check back.
    await choose('Mark as returned');
    await dialog.getByLabel('Returned').fill(inputDate(new Date(paidOn.getTime() + 86_400_000)));
    await dialog.getByLabel(/^Fee/).fill('30');
    await expect(dialog).toContainText('Leaves $30.00 open');
    await dialog.getByRole('button', { name: 'Record return' }).click();
    await said(page, 'Return recorded');
    await expect(balance).toHaveText('Balance due$30.00');
    await expect(check.getByText('Returned', { exact: true })).toBeVisible();
    await expect(page.getByText('Returned payment fee')).toBeVisible();
    await seen(page);
    await fits(page);

    // It was the wrong check.
    await choose('Edit return');
    await dialog.getByRole('button', { name: 'Undo' }).click();
    const question = page.getByRole('dialog', { name: 'Undo this return?' });
    await expect(question).toContainText('The $30.00 fee is removed as well.');
    await question.getByRole('button', { name: 'Undo' }).click();
    await said(page, 'Payment marked as received');
    await expect(balance).toHaveText('Credit on account$200.00');
    await expect(page.getByText('Returned payment fee')).toHaveCount(0);

    // And it was for the neighbor's rent.
    await choose('Change lease');
    await dialog.getByLabel('Lease').selectOption(late.id);
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText(/^Payment moved to Dana Das/)).toBeVisible();
    await expect(check).toHaveCount(0);
    await expect(balance).toHaveText('Balance due$0.00');
    await page.getByRole('link', { name: 'Open', exact: true }).click();
    await expect(page).toHaveURL(`/leases/${late.id}/ledger`);
    await page.getByRole('button', { name: 'Payments', exact: true }).click();
    await expect(history.getByText('Check 1042')).toBeVisible();
    const moved = await client.payment.findUniqueOrThrow({ where: { id } });
    expect(moved).toMatchObject({ leaseId: late.id, status: 'SUCCEEDED', returnedOn: null });

    // Both leases keep what was done, and who did it.
    await page.goto(`/leases/${paid.id}?tab=activity`);
    for (const text of [
      /^Refund changed: \$50\.00 .*\$60\.00/,
      /^Refund removed: \$60\.00/,
      /^Payment marked as returned: \$200\.00 .*\$30\.00 fee/,
      /^Payment marked as received: \$200\.00/,
      /^Payment moved to Dana Das .*Check 1042/,
    ])
      await expect(page.getByRole('listitem').filter({ hasText: text }).first()).toContainText(
        'Morgan Manager',
      );
    await context.close();
  });

test('the refund of the last payment opens over the rent roll', async ({ browser }) => {
  const { email, paid } = await office(client);
  const page = await (
    await browser.newContext({ viewport: { width: 1440, height: 1000 } })
  ).newPage();
  await signInTo(page, '/payments', email, PASSWORD);
  const row = page.locator(`tbody tr[data-lease="${paid.id}"]`);
  await expect(row).toContainText('Paid');
  await row.getByRole('button', { name: 'Actions for Alex Rivera' }).click();
  await row.getByRole('link', { name: 'Refund' }).click();
  const dialog = page.getByRole('dialog', { name: 'Refund payment' });
  await expect(dialog.getByLabel('Amount')).toHaveValue('1,850.00');
  await seen(page);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  // Reloading does not open it again.
  await expect(page).not.toHaveURL(/refund=/);
  await page.reload();
  await expect(row).toContainText('Paid');
  await expect(dialog).toHaveCount(0);

  await row.getByRole('button', { name: 'Actions for Alex Rivera' }).click();
  await row.getByRole('link', { name: 'Refund' }).click();
  await dialog.getByRole('radio', { name: 'Zelle' }).check();
  await dialog.getByRole('button', { name: 'Record refund' }).click();
  await said(page, 'Refund recorded');
  await expect(page).not.toHaveURL(/refund=/);
  await expect(row).toContainText(/Pending|Late/);
  await page.context().close();
});
