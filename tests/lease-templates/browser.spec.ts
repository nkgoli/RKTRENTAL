import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { fits, signInTo } from '../lease-create/builder';

const LIBRARY = '/leases/templates';
const editor = (page: Page) => page.getByRole('region', { name: 'Lease template', exact: true });
const status = (page: Page) => editor(page).locator('header').getByRole('status');
const publish = (page: Page) => page.getByRole('button', { name: 'Publish', exact: true });
const mode = (page: Page, name: 'Edit' | 'Preview' | 'History') =>
  page.getByRole('group', { name: 'View' }).getByRole('button', { name, exact: true });
const wording = (page: Page, title: string) =>
  page.getByRole('textbox', { name: `${title} wording`, exact: true });

const seen = async (page: Page) => {
  // The title arrives after the page itself.
  await expect(page).toHaveTitle(/\S/);
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze();
  expect(violations.map(({ id, nodes }) => [id, nodes.map(({ html }) => html)])).toEqual([]);
};

/** Creates a template from the picker and waits until it can be typed in. */
async function create(page: Page, search: string) {
  const picker = page.getByRole('dialog', { name: 'New template' });
  await picker.getByRole('searchbox').fill(search);
  await picker.getByRole('button', { name: 'Create', exact: true }).click();
  await expect(page).toHaveURL(/\/leases\/templates\/[^/?]+$/, { timeout: 15_000 });
  await expect(editor(page)).not.toHaveAttribute('inert', '');
}

async function addClause(page: Page, title: string, body: string) {
  await page.getByRole('button', { name: 'Add clause', exact: true }).last().click();
  await page.getByRole('combobox', { name: /^Search or name/ }).fill(title);
  await page.getByRole('option', { name: `New “${title}”` }).click();
  await wording(page, title).fill(body);
}

/** From the library, so each run leaves the templates as it found them. */
async function remove(page: Page, name: string) {
  await page.goto(LIBRARY);
  await page.getByRole('button', { name: `More for ${name}`, exact: true }).click();
  // The menu opens past the edge of its card instead of being cut off by it.
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeInViewport({
    ratio: 1,
  });
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page
    .getByRole('dialog', { name: `Delete ${name}?` })
    .getByRole('button', { name: 'Delete', exact: true })
    .click();
  await expect(page.getByText(`${name} deleted`)).toBeVisible();
  await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
}

test('a state lease is created, edited, published and put back', async ({ page }) => {
  test.setTimeout(90_000);
  await signInTo(page, LIBRARY);
  await seen(page);
  await page.getByRole('link', { name: 'New template' }).click();
  const picker = page.getByRole('dialog', { name: 'New template' });
  // What is picked is shown as the lease it makes.
  await picker.getByRole('searchbox').fill('oregon');
  await expect(picker.getByRole('radio', { name: 'Oregon' })).toBeChecked();
  await expect(picker.getByRole('region', { name: 'Preview' })).toContainText('Security deposit');
  await seen(page);
  await create(page, 'oregon');
  const name = `Oregon lease ${Date.now()}`;
  await expect(status(page)).toHaveText('Version 1');
  await expect(publish(page)).toBeDisabled();
  await seen(page);

  // Saved while typing; only Publish gives it to new leases.
  await page.getByRole('textbox', { name: 'Template name' }).fill(name);
  await addClause(page, 'Bicycles', 'Keep bicycles in the bicycle room.');
  await expect(status(page)).toHaveText('Draft saved');
  await page.reload();
  await expect(editor(page)).not.toHaveAttribute('inert', '');
  await expect(wording(page, 'Bicycles')).toHaveText('Keep bicycles in the bicycle room.');

  await wording(page, 'Bicycles').fill('Keep bicycles out of the halls.');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(wording(page, 'Bicycles')).toHaveText('Keep bicycles in the bicycle room.');
  await page.getByRole('button', { name: 'Redo' }).click();
  await expect(wording(page, 'Bicycles')).toHaveText('Keep bicycles out of the halls.');

  // A local rule is one value, wherever the wording says it.
  const guests = page.getByRole('textbox', { name: 'Guest stay limit (days)' });
  await guests.fill('10');
  await expect(wording(page, 'Guests')).toContainText('up to 10 days');
  await publish(page).click();
  await expect(status(page)).toHaveText('Version 2');
  await expect(publish(page)).toBeDisabled();

  // The example lease answers what the template leaves open.
  await mode(page, 'Preview').click();
  const paper = page.getByRole('article');
  await expect(paper).toContainText('may not keep or host a pet');
  await page.getByRole('radio', { name: 'Pets allowed' }).check({ force: true });
  await expect(paper).not.toContainText('may not keep or host a pet');
  await seen(page);

  await mode(page, 'History').click();
  await page.getByRole('button', { name: /^Version 1 / }).click();
  await expect(paper).toContainText('up to 14 days');
  await expect(paper).not.toContainText('bicycles');
  await seen(page);
  await page.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect(mode(page, 'Edit')).toHaveAttribute('aria-pressed', 'true');
  await expect(wording(page, 'Guests')).toContainText('up to 14 days');
  await expect(page.getByRole('textbox', { name: 'Bicycles wording' })).toHaveCount(0);
  await expect(status(page)).toHaveText('Draft saved');
  await publish(page).click();
  await expect(status(page)).toHaveText('Version 3');

  const restored = await page.getByRole('textbox', { name: 'Template name' }).inputValue();
  await remove(page, restored);
});

test('a template with contradicting clauses is not published', async ({ page }) => {
  await signInTo(page, `${LIBRARY}?new=1`);
  await create(page, 'general');
  await page.getByRole('textbox', { name: 'Template name' }).fill(`Conflict check ${Date.now()}`);
  const conflicts = page.getByRole('button', { name: /^\d+ conflicts?$/ });
  await expect(conflicts).toHaveCount(0);
  await addClause(page, 'Guest rooms', 'A guest may stay up to 30 days in any six-month period.');
  await expect(conflicts).toHaveText('1 conflict');
  await publish(page).click();
  const list = page.getByRole('dialog', { name: 'Conflicts' });
  await expect(list).toContainText('Guests');
  await expect(list).toContainText('Guest rooms');
  await seen(page);
  await expect(status(page)).toHaveText('Draft saved');
  await page.keyboard.press('Escape');
  await page.getByRole('textbox', { name: 'Guest rooms wording' }).fill('Guests may use the pool.');
  await expect(conflicts).toHaveCount(0);
  await publish(page).click();
  await expect(status(page)).toHaveText('Version 2');
  await remove(page, await page.getByRole('textbox', { name: 'Template name' }).inputValue());
});

test('typing is kept while the server cannot be reached', async ({ page }) => {
  await signInTo(page, `${LIBRARY}?new=1`);
  await create(page, 'blank');
  const address = '**/leases/templates/**';
  await page.route(address, (route) =>
    route.request().method() === 'POST' ? route.abort('failed') : route.continue(),
  );
  const name = page.getByRole('textbox', { name: 'Template name' });
  const typed = `Kept while offline ${Date.now()}`;
  await name.fill(typed);
  await expect(status(page)).toHaveText('Not saved');
  await expect(name).toHaveValue(typed);
  await page.unroute(address);
  await page.getByRole('alert').getByRole('button', { name: 'Retry' }).click();
  await expect(status(page)).toHaveText('Draft saved');
  await page.reload();
  await expect(name).toHaveValue(typed);
  await remove(page, typed);
});

test('a template is written on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInTo(page, LIBRARY);
  await fits(page);
  await seen(page);
  await page.getByRole('link', { name: 'New template' }).click();
  await fits(page);
  await seen(page);
  await create(page, 'texas');
  // Its name is not part of the lease, so a new one needs no new version.
  await page.getByRole('textbox', { name: 'Template name' }).fill(`Phone lease ${Date.now()}`);
  await expect(status(page)).toHaveText('Version 1');
  await fits(page);
  await seen(page);
  const dock = page.getByRole('navigation', { name: 'Template tools' });
  await dock.getByRole('button', { name: 'Outline' }).click();
  const outline = page.getByRole('dialog', { name: 'Outline' });
  await seen(page);
  await outline.getByRole('button', { name: /Guests/ }).click();
  await expect(outline).toBeHidden();
  await expect(wording(page, 'Guests')).toBeInViewport();
  await dock.getByRole('button', { name: 'Settings' }).click();
  await page.getByRole('textbox', { name: 'Guest stay limit (days)' }).fill('12');
  await seen(page);
  await page.keyboard.press('Escape');
  await expect(wording(page, 'Guests')).toContainText('up to 12 days');
  await fits(page);
  await expect(status(page)).toHaveText('Draft saved');
  await remove(page, await page.getByRole('textbox', { name: 'Template name' }).inputValue());
});
