import { expect, test } from '@playwright/test';
import { fits, managerEmail, managerPassword, seen, signInTo } from '../lease-create/editor';
import { days } from '../support/sample-lease';

// What an owner got by check: written down, put right and taken off again, so that the seed is as it
// was. Runs against a throwaway seeded database only.
const month = days.month(-1);
const monthName = new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' });
const thisMonth = `${monthName.format(days.first(0))} ${days.first(0).getUTCFullYear()}`;

for (const [width, height] of [
  [1440, 1000],
  [390, 844],
])
  test(`a payout is recorded, put right and removed at ${width}px`, async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width, height } });
    const page = await context.newPage();
    await signInTo(page, `/payments?month=${month}`, managerEmail, managerPassword);
    const card = page.getByRole('region', { name: 'Owner payouts' });
    const ready = card.getByRole('list', { name: 'Ready by property' }).getByRole('listitem');
    const sent = card.getByRole('list', { name: 'Sent' }).getByRole('listitem');
    const maple = ready.filter({ hasText: 'Maple Court' });
    const total = card.locator('p').first();
    // What the sample has: one sent by a provider, which stays as it is, and one by hand.
    await expect(sent.filter({ hasText: 'Maple Court' })).not.toContainText('Edit');
    await expect(sent.filter({ hasText: '18 Elm Street' })).toContainText(
      'Check 2051 · $150 kept · Less my fee',
    );
    const before = { maple: await maple.innerText(), total: await total.innerText() };
    const count = await sent.count();
    await fits(page);

    await maple.getByRole('button', { name: 'Record payout for Maple Court' }).click();
    const form = page.getByRole('dialog', { name: 'Record payout' });
    await expect(form.getByLabel('Property')).toHaveValue('seed-property-maple');
    await expect(form.getByLabel('Month')).toHaveValue(month);
    const amount = form.getByLabel('Amount');
    const all = Number((await amount.inputValue()).replaceAll(',', ''));
    expect(all).toBeGreaterThan(500);
    await form.getByLabel(/^Kept for fees and costs/).fill('250');
    await expect(amount).toHaveValue(
      (all - 250).toLocaleString('en-US', { minimumFractionDigits: 2 }),
    );
    await seen(page);
    await form.getByRole('button', { name: 'Record payout' }).click();
    await expect(form.getByText('Choose how it was paid.')).toBeVisible();
    await form.getByRole('radio', { name: 'Check', exact: true }).check();
    await form.getByLabel(/^Check number/).fill('3107');
    await form.getByLabel(/^Note/).fill('Less the plumber');
    await form.getByRole('button', { name: 'Record payout' }).click();
    await expect(page.getByText('Payout recorded', { exact: true })).toBeVisible();
    await expect(form).toHaveCount(0);

    const mine = sent.filter({ hasText: 'Check 3107' });
    await expect(mine).toContainText('$250 kept · Less the plumber');
    await expect(maple).toContainText('$250 kept');
    await expect(maple.getByRole('button')).toHaveCount(0);
    await expect(page.getByText('Payout recorded', { exact: true })).toHaveCount(0);
    await seen(page);
    await fits(page);

    // It was less than that.
    await mine.getByRole('button', { name: /^Edit payout for Maple Court/ }).click();
    const edit = page.getByRole('dialog', { name: 'Edit payout' });
    await expect(edit.getByRole('radio', { name: 'Check', exact: true })).toBeChecked();
    await edit.getByLabel('Amount').fill('400');
    await expect(edit.getByText(/^Leaves \$[\d,.]+ to send$/)).toBeVisible();
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Payout saved', { exact: true })).toBeVisible();
    await expect(mine).toContainText('$400');
    await expect(maple.getByRole('button', { name: /^Record payout/ })).toBeVisible();

    // It was for this month: it goes there, and there is a way to it.
    await mine.getByRole('button', { name: /^Edit/ }).click();
    await edit.getByLabel('Month').selectOption(days.month(0));
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(sent).toHaveCount(count);
    await page.getByRole('link', { name: thisMonth }).last().click();
    await expect(page).toHaveURL(`/payments?month=${days.month(0)}`);
    await mine.getByRole('button', { name: /^Edit/ }).click();
    await edit.getByRole('button', { name: 'Remove' }).click();
    await page
      .getByRole('dialog', { name: 'Remove this payout?' })
      .getByRole('button', { name: 'Remove' })
      .click();
    await expect(page.getByText('Payout removed', { exact: true })).toBeVisible();
    await expect(mine).toHaveCount(0);

    await page.goto(`/payments?month=${month}`);
    await expect(sent).toHaveCount(count);
    expect({ maple: await maple.innerText(), total: await total.innerText() }).toEqual(before);
    await context.close();
  });
