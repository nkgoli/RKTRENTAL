import { expect, test } from '@playwright/test';
import { connect } from '../../src/lib/db/connect';
import { office, PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';

const db = connect();
test.afterAll(() => db.$disconnect());

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test(`a saved ROI analysis is deleted at ${width}px`, async ({ page }) => {
    const { email, propertyId, organizationId } = await office(db);
    await page.setViewportSize({ width, height });
    await signInTo(page, `/roi-analysis?property=${propertyId}`, email, PASSWORD);
    const main = page.getByRole('main');
    const more = main.locator('summary[aria-label="More actions"]');
    const entry = page
      .getByRole('group', { name: 'More actions' })
      .getByRole('button', { name: 'Delete analysis' });
    const kept = () => db.roiAnalysisState.count({ where: { organizationId } });
    await expect(main.getByText('Not saved', { exact: true })).toBeVisible();
    await more.click();
    await expect(entry).toHaveCount(0);
    await page.keyboard.press('Escape');

    await main.locator('summary[aria-label="Save analysis"]').click();
    await main.getByRole('button', { name: 'Save draft' }).click();
    await expect(main.getByText('Saved · draft', { exact: true })).toBeVisible();
    expect(await kept()).toBe(1);
    await more.click();
    await entry.click();
    const question = page.getByRole('dialog', { name: 'Delete this analysis?' });
    await seen(page);
    await fits(page);
    await question.getByRole('button', { name: 'Cancel' }).click();
    await expect(more).toBeFocused();
    await more.click();
    await entry.click();
    await question.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByText('Analysis deleted')).toBeVisible();
    await expect(main.getByText('Not saved', { exact: true })).toBeVisible();
    await expect(more).toBeFocused();
    expect(await kept()).toBe(0);
    await page.reload();
    await expect(main.getByText('Not saved', { exact: true })).toBeVisible();
  });
