import { expect, test, type Page } from '@playwright/test';
import { fits, seen, signInTo, terms, unfold } from '../lease-create/editor';

const LIBRARY = '/leases/templates';
const editor = (page: Page) => page.getByRole('region', { name: 'Lease template', exact: true });
const bar = (page: Page) => editor(page).locator('header').first();
const status = (page: Page) => bar(page).getByRole('status');
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const publish = (page: Page) => button(page, 'Publish');
const wording = (page: Page, title: string) =>
  page.getByRole('textbox', { name: `${title} wording`, exact: true });
const nameField = (page: Page) => terms(page).getByRole('textbox', { name: 'Name' });
const beside = (page: Page, name: string | RegExp) => page.getByRole('complementary', { name });
const menu = async (page: Page, entry: string) => {
  await bar(page).locator('summary').click();
  await bar(page).getByRole('listitem').getByRole('button', { name: entry, exact: true }).click();
};

/** Nothing works until the page has loaded its script. */
async function ready(page: Page) {
  await expect(page).toHaveURL(/\/leases\/templates\/[^/?]+$/, { timeout: 15_000 });
  await expect(editor(page)).not.toHaveAttribute('inert', '');
}

/** Makes a ready-made lease the landlord's own, and opens it. */
async function own(page: Page, address: string, name: RegExp) {
  await page.goto(`${LIBRARY}?new=${address}`);
  await button(page, 'Make it yours').click();
  await beside(page, name).getByRole('link', { name: 'Edit', exact: true }).click();
  await ready(page);
}

async function addClause(page: Page, title: string, body: string) {
  await button(page, 'Add clause').click();
  await page.getByRole('combobox', { name: 'Search or name a new one' }).fill(title);
  await page.getByRole('option', { name: `New “${title}”` }).click();
  await wording(page, title).fill(body);
}

/** Back to the list and gone, so each run leaves the templates as it found them. */
async function remove(page: Page, name: string) {
  await bar(page).getByRole('link', { name: 'Close' }).click();
  await expect(page).toHaveURL(/\/leases\/templates\?template=/);
  await beside(page, name).locator('summary').click();
  await expect(button(page, 'Delete')).toBeInViewport({ ratio: 1 });
  await button(page, 'Delete').click();
  await page
    .getByRole('dialog', { name: `Delete ${name}?` })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await expect(page.getByText(`${name} deleted`)).toBeVisible();
  await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
}

test('a state lease is made one’s own, edited, published and put back', async ({ page }) => {
  test.setTimeout(90_000);
  await signInTo(page, LIBRARY);
  await seen(page);
  await page.getByRole('link', { name: 'OR, Oregon' }).click();
  // It is shown as the lease it makes.
  await expect(beside(page, 'Oregon')).toContainText('Security deposit');
  await seen(page);
  await button(page, 'Make it yours').click();
  await beside(page, /^Oregon lease/)
    .getByRole('link', { name: 'Edit', exact: true })
    .click();
  await ready(page);
  await expect(status(page)).toHaveText('Saved');
  await expect(bar(page).getByRole('link', { name: 'Use' })).toBeVisible();
  await seen(page);

  // Saved while typing; only Publish gives it to new leases.
  const name = `Oregon lease ${Date.now()}`;
  await nameField(page).fill(name);
  await addClause(page, 'Bicycles', 'Keep bicycles in the bicycle room.');
  await expect(status(page)).toHaveText('Saved');
  await page.reload();
  await ready(page);
  await expect(wording(page, 'Bicycles')).toHaveText('Keep bicycles in the bicycle room.');

  await wording(page, 'Bicycles').fill('Keep bicycles out of the halls.');
  await button(page, 'Undo').click();
  await expect(wording(page, 'Bicycles')).toHaveText('Keep bicycles in the bicycle room.');
  await button(page, 'Redo').click();
  await expect(wording(page, 'Bicycles')).toHaveText('Keep bicycles out of the halls.');

  // A value is set once, wherever the wording says it.
  await unfold(page, 'Other values');
  await terms(page).getByRole('textbox', { name: 'Guest stay limit (days)' }).fill('10');
  await expect(wording(page, 'Guests')).toContainText('up to 10 days');
  await seen(page);
  await publish(page).click();
  await expect(page.getByText('Version 2 published')).toBeVisible();

  // The sample lease answers what the template leaves open.
  await button(page, 'Preview').click();
  const paper = page.getByRole('region', { name: 'Lease', exact: true });
  await expect(paper).toContainText('may not keep or host a pet');
  await page.getByRole('radio', { name: 'Pets allowed' }).check({ force: true });
  await expect(paper).not.toContainText('may not keep or host a pet');
  await seen(page);
  await button(page, 'Edit').click();

  await menu(page, 'Versions');
  await beside(page, 'Versions')
    .getByRole('button', { name: /^Version 1/ })
    .click();
  await expect(paper).toContainText('up to 14 days');
  await expect(paper).not.toContainText('bicycles');
  await seen(page);
  await button(page, 'Restore').click();
  await expect(wording(page, 'Guests')).toContainText('up to 14 days');
  await expect(wording(page, 'Bicycles')).toHaveCount(0);
  await publish(page).click();
  await expect(page.getByText('Version 3 published')).toBeVisible();
  // Restoring brings back the wording, not the name it had.
  await remove(page, name);
});

test('a template with contradicting clauses is not published', async ({ page }) => {
  await signInTo(page, LIBRARY);
  await own(page, 'any', /^General lease/);
  const name = `Conflict check ${Date.now()}`;
  await nameField(page).fill(name);
  const list = page.getByRole('region', { name: 'Conflicts' });
  await expect(list).toHaveCount(0);
  await addClause(page, 'Guest rooms', 'A guest may stay up to 30 days in any six-month period.');
  await expect(list).toContainText('Guests');
  await expect(list).toContainText('Guest rooms');
  await publish(page).click();
  await expect(button(page, 'Publish anyway')).toBeVisible();
  await expect(publish(page)).toBeVisible();
  await seen(page);
  await wording(page, 'Guest rooms').fill('Guests may use the pool.');
  await expect(list).toHaveCount(0);
  await publish(page).click();
  await expect(page.getByText('Version 2 published')).toBeVisible();
  await remove(page, name);
});

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test(`a template is put away and comes back at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await signInTo(page, LIBRARY);
    await own(page, 'any', /^General lease/);
    const name = `Old wording ${Date.now()}`;
    await nameField(page).fill(name);
    await expect(status(page)).toHaveText('Saved');
    const address = page.url();
    const panel = beside(page, name);
    const yours = page.getByRole('region', { name: 'Yours', exact: true });
    const row = yours.getByRole('link', { name: new RegExp(`^${name}`) });
    const away = yours.locator('details').filter({ hasText: 'Archived' });
    const toast = (text: string) => page.getByRole('status').filter({ hasText: text });
    const archive = async () => {
      await panel.locator('summary').click();
      await button(page, 'Archive').click();
      await expect(panel).toHaveCount(0);
      await expect(row).toHaveCount(0);
      await expect(yours).toBeFocused();
    };
    await bar(page).getByRole('link', { name: 'Close' }).click();
    await archive();
    await toast(`${name} archived`).getByRole('button', { name: 'Undo' }).click();
    await expect(row).toBeVisible();
    await toast(`${name} restored`).getByRole('button', { name: 'Dismiss' }).click();
    await row.click();
    await archive();
    await toast(`${name} archived`).getByRole('button', { name: 'Dismiss' }).click();

    await away.locator('summary').first().click();
    await expect(row).toBeVisible();
    await seen(page);
    await fits(page);
    // It can still be read, but not written: its address leads back to the list.
    await page.goto(address);
    await expect(page).toHaveURL(new RegExp(`${LIBRARY}\\?template=[^/]+$`));
    await expect(panel).toContainText('Archived');
    await expect(panel.getByRole('link', { name: 'Use' })).toHaveCount(0);
    await seen(page);
    await fits(page);
    await panel.getByRole('button', { name: 'Restore' }).click();
    await expect(panel.getByRole('link', { name: 'Use' })).toBeVisible();
    // It stays open, and the keyboard stays with it.
    await expect(panel.locator(':focus')).toHaveCount(1);
    await panel.getByRole('link', { name: 'Edit', exact: true }).click();
    await ready(page);
    await remove(page, name);
  });

test('typing is kept while the server cannot be reached', async ({ page }) => {
  await signInTo(page, LIBRARY);
  await button(page, 'Blank template').click();
  await ready(page);
  // The first thing it needs is a name.
  await expect(nameField(page)).toBeFocused();
  await seen(page);
  const address = '**/leases/templates/**';
  await page.route(address, (route) =>
    route.request().method() === 'POST' ? route.abort('failed') : route.continue(),
  );
  const typed = `Kept while offline ${Date.now()}`;
  await page.keyboard.type(typed);
  await expect(status(page)).toHaveText('Not saved');
  await expect(nameField(page)).toHaveValue(typed);
  await bar(page).getByRole('link', { name: 'Close' }).click();
  const asked = page.getByRole('dialog', { name: 'Leave without saving?' });
  // It tries to save once more before it asks.
  await expect(asked).toBeVisible();
  await seen(page);
  await asked.getByRole('button', { name: 'Cancel' }).click();
  await page.unroute(address);
  await page.getByRole('alert').getByRole('button', { name: 'Retry' }).click();
  await expect(status(page)).toHaveText('Saved');
  await page.reload();
  await ready(page);
  await expect(nameField(page)).toHaveValue(typed);
  await remove(page, typed);
});

test('what a template usually says is what its next lease starts with', async ({ page }) => {
  test.setTimeout(90_000);
  await signInTo(page, LIBRARY);
  await own(page, 'any', /^General lease/);
  const name = `Usual terms ${Date.now()}`;
  await nameField(page).fill(name);
  const side = terms(page);
  await side.getByRole('combobox', { name: 'Due on the' }).selectOption('5th');
  await side.getByRole('textbox', { name: 'Late fee' }).fill('60');
  await side.getByRole('switch', { name: 'Pets' }).click();
  await side.getByRole('switch', { name: 'Smoking' }).click();
  await expect(wording(page, 'Rent')).toContainText('on the 5th day of each month');
  await expect(wording(page, 'Smoking and vaping')).toHaveCount(0);
  await publish(page).click();
  await expect(page.getByText('Version 2 published')).toBeVisible();

  // Which home it is for is asked first. Nothing is saved until something is typed.
  await bar(page).getByRole('link', { name: 'Use' }).click();
  await page.getByRole('list', { name: 'Homes', exact: true }).getByRole('link').first().click();
  const lease = page.getByRole('region', { name: 'Create lease' });
  await expect(lease).not.toHaveAttribute('inert', '');
  await expect(side).toContainText(name);
  await expect(side.getByRole('combobox', { name: 'Due on the' })).toHaveValue('5');
  await expect(side.getByRole('textbox', { name: 'Late fee' })).toHaveValue('$60');
  await expect(side.getByRole('switch', { name: 'Pets' })).toBeChecked();
  await expect(side.getByRole('switch', { name: 'Smoking' })).toBeChecked();
  await page.goBack();
  await page.goBack();
  await ready(page);
  await remove(page, name);
});

test('a template is written on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInTo(page, LIBRARY);
  await fits(page);
  await seen(page);
  await page.getByRole('link', { name: /^TX, Texas/ }).click();
  // What was opened covers the list.
  await expect(beside(page, 'Texas')).toBeInViewport();
  await fits(page);
  await seen(page);
  await button(page, 'Make it yours').click();
  await beside(page, /^Texas lease/)
    .getByRole('link', { name: 'Edit', exact: true })
    .click();
  await ready(page);
  // Its name is not part of the lease, so a new one needs no new version.
  const name = `Phone lease ${Date.now()}`;
  await nameField(page).fill(name);
  await expect(status(page)).toHaveText('Saved');
  await expect(publish(page)).toHaveCount(0);
  await fits(page);
  await seen(page);

  await unfold(page, 'Contents');
  await seen(page);
  await page
    .getByRole('navigation', { name: 'Contents' })
    .getByRole('button', { name: /Guests/ })
    .click();
  await expect(wording(page, 'Guests')).toBeInViewport();
  await seen(page);
  const show = page.getByRole('group', { name: 'Show' });
  await show.getByRole('button', { name: 'Terms' }).click();
  await unfold(page, 'Other values');
  await terms(page).getByRole('textbox', { name: 'Guest stay limit (days)' }).fill('12');
  await seen(page);
  await show.getByRole('button', { name: 'Lease', exact: true }).click();
  await expect(wording(page, 'Guests')).toContainText('up to 12 days');
  await fits(page);

  // What the bar has no room for is in the menu.
  await menu(page, 'Undo');
  await expect(wording(page, 'Guests')).toContainText('up to 14 days');
  await menu(page, 'Preview');
  await expect(page.getByRole('region', { name: 'Lease', exact: true })).toContainText('$1,775.00');
  await fits(page);
  await seen(page);
  await button(page, 'Edit').click();
  await expect(status(page)).toHaveText('Saved');
  await remove(page, name);
});
