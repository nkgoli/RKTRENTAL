import { expect, type Locator, type Page } from '@playwright/test';

/** Writes something down, with the button that stands there for it. */
export async function writeNote(page: Page, text: string, there: Page | Locator = page) {
  await there.getByRole('button', { name: 'Add note', exact: true }).click();
  const box = page.getByRole('dialog', { name: 'Add note' });
  await box.getByLabel('Note').fill(text);
  await box.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(box).toHaveCount(0);
}
