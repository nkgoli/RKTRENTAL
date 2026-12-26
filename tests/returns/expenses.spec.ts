import { expect, test, type Locator, type Page } from '@playwright/test';

// Expenses that are entered, put right and removed again, so that the seed is as it was.
test.describe.configure({ timeout: 90_000 });

const elm = 'seed-property-elm';
/** The smallest picture there is. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

async function signIn(page: Page) {
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill('jordan.mills@rocketrental.example');
  await page.getByLabel('Password').fill('JordanDemo#2026');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard$/);
}
const fits = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);
const list = (page: Page) => page.getByRole('table', { name: 'Expenses' });
const dollars = (text: string | null) =>
  Number(
    /[-−]?\$[\d,]+/
      .exec(text ?? '')![0]
      .replace(/[$,]/g, '')
      .replace('−', '-'),
  );
/** What the card and the figures at the top say was spent and is left. */
const totals = async (page: Page) => [
  dollars(await page.getByText(/^\$[\d,]+ total$/).textContent()),
  dollars(
    await page
      .getByRole('article')
      .filter({ hasText: /^Net operating income/ })
      .textContent(),
  ),
];
const form = (page: Page, name = 'Edit expense') => page.getByRole('dialog', { name });
const said = (page: Page, text: string) => page.getByText(text, { exact: true });
/** Does something further down and waits for the answer: the page stays where it is. */
async function inPlace(what: Locator, act: () => Promise<void>, answer: () => Promise<void>) {
  const top = () => what.page().evaluate(() => window.scrollY);
  await what.scrollIntoViewIfNeeded();
  const before = await top();
  expect(before).toBeGreaterThan(0);
  await act();
  await answer();
  expect(await top()).toBe(before);
}

for (const width of [1280, 390])
  test(`an expense is entered, found, put right and removed at ${width}px`, async ({ page }) => {
    // Its own name each time: a run that was stopped halfway leaves its expense behind.
    const vendor = `City Water ${Date.now().toString(36)}`;
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await signIn(page);
    await page.goto('/returns');
    const [spent, left] = await totals(page);

    await page.getByRole('button', { name: 'Add expense' }).click();
    const add = form(page, 'Add expense');
    await add.getByRole('button', { name: 'Add expense' }).click();
    await expect(add.getByText('Choose a category.')).toBeVisible();
    await expect(add.getByLabel('Property')).toBeFocused();
    expect(await fits(page)).toBe(true);
    await add.getByLabel('Property').selectOption({ label: '18 Elm Street' });
    await add.getByLabel('Category').selectOption({ label: 'Utilities' });
    await add.getByLabel('Amount').fill('1,234');
    await add.getByLabel(/^Vendor/).fill(vendor);
    await add.getByRole('button', { name: 'Add expense' }).click();
    await expect(said(page, 'Expense added')).toBeVisible();
    await expect.poll(() => totals(page)).toEqual([spent + 1234, left - 1234]);
    const row = list(page).getByRole('row').filter({ hasText: vendor });
    await expect(row).toContainText('$1,234.00');
    expect(await fits(page)).toBe(true);

    const search = page.getByRole('searchbox', { name: 'Search expenses' });
    await inPlace(
      search,
      () => search.pressSequentially(`1,234 ${vendor}`, { delay: 40 }),
      async () => {
        await expect(page).toHaveURL(
          new RegExp(`[?&]q=1%2C234\\+City\\+Water\\+${vendor.slice(11)}`),
        );
        await expect(list(page).getByRole('row')).toHaveCount(2);
        await expect(search).toHaveValue(`1,234 ${vendor}`);
      },
    );

    // The dollars were cents: it is put right.
    await row.getByRole('button', { name: /^Edit Utilities, \$1,234\.00/ }).click();
    await expect(form(page).getByLabel('Amount')).toHaveValue('1,234.00');
    await form(page).getByLabel('Amount').fill('12');
    await form(page).getByRole('button', { name: 'Save' }).click();
    await expect(said(page, 'Expense saved')).toBeVisible();
    await expect(said(page, 'No matches.')).toBeVisible();
    await search.fill('');
    await expect(row).toContainText('$12.00');
    await expect.poll(() => totals(page)).toEqual([spent + 12, left - 12]);

    // With a day outside the range it leaves the list, and is still within reach.
    await row.getByRole('button', { name: /^Edit/ }).click();
    await form(page).getByLabel('Date').fill('2019-05-06');
    await form(page).getByRole('button', { name: 'Save' }).click();
    await expect.poll(() => totals(page)).toEqual([spent, left]);
    await expect(row).toHaveCount(0);
    await page.getByRole('link', { name: 'Show', exact: true }).last().click();
    await expect(page).toHaveURL(
      `/properties/${elm}/returns?period=CUSTOM&from=2019-05&to=2019-05#expenses`,
    );
    await expect(row).toContainText('May 6, 2019');
    await expect(row).toBeInViewport();
    expect(await fits(page)).toBe(true);

    await row.getByRole('button', { name: /^Edit/ }).click();
    await form(page).getByRole('button', { name: 'Remove' }).click();
    const sure = form(page, 'Remove this expense?');
    await expect(sure).toContainText('$12.00 · May 6, 2019');
    await sure.getByRole('button', { name: 'Remove' }).click();
    await expect(said(page, 'Expense removed')).toBeVisible();
    await expect(said(page, 'No expenses this period.')).toBeVisible();
  });

for (const width of [1280, 390])
  test(`what repeats, and the receipt of a cost at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await signIn(page);
    await page.goto('/returns');
    const repeating = page.getByRole('list', { name: 'Repeating costs' }).getByRole('listitem');
    await expect(repeating).toHaveCount(5);
    const dues = repeating.filter({ hasText: 'HOA fees' });
    await expect(dues).toContainText('18 Elm Street');
    await expect(dues).toContainText(/HOA fees · Elm Street Association · Next [A-Z][a-z]{2} 3, /);
    await expect(dues).toContainText('$120.00 a month');
    expect(await fits(page)).toBe(true);

    // It is put right from its next time on, and is then as it was.
    for (const [amount, rate] of [
      ['125', '$125.00 a month'],
      ['120', '$120.00 a month'],
    ]) {
      await dues.getByRole('button', { name: /^Edit 18 Elm Street, HOA fees/ }).click();
      const edit = form(page, 'Edit repeating cost');
      await edit.getByLabel('Amount').fill(amount);
      expect(await fits(page)).toBe(true);
      await edit.getByRole('button', { name: 'Save' }).click();
      await expect(edit).toHaveCount(0);
      await expect(dues).toContainText(rate);
    }

    await page.goto('/returns?category=REPAIRS&property=seed-property-maple');
    const receipt = page.getByRole('link', { name: 'Receipt Northstar Repairs receipt.pdf' });
    const cost = list(page).getByRole('row').filter({ has: receipt });
    const paper = await page.request.get((await receipt.getAttribute('href'))!);
    expect([paper.status(), paper.headers()['content-type']]).toEqual([200, 'application/pdf']);
    await cost.getByRole('button').click();
    const edit = form(page);
    await expect(edit.getByRole('link', { name: 'Northstar Repairs receipt.pdf' })).toBeVisible();
    const photo = { name: 'Invoice.png', mimeType: 'image/png', buffer: PNG };
    await edit.getByLabel('Add receipt').setInputFiles(photo);
    await edit.getByRole('button', { name: 'Save' }).click();
    const added = cost.getByRole('link', { name: 'Receipt Invoice.png' });
    await expect(added).toBeVisible();
    expect(await fits(page)).toBe(true);
    await cost.getByRole('button').click();
    await edit.getByRole('button', { name: 'Remove Invoice.png' }).click();
    await edit.getByRole('button', { name: 'Save' }).click();
    await expect(edit).toHaveCount(0);
    await expect(added).toHaveCount(0);
    await expect(receipt).toBeVisible();
  });

test('a category narrows the list down, and goes along to other pages and ranges', async ({
  page,
}) => {
  await signIn(page);
  await page.goto('/returns');
  const kinds = async () => [
    ...new Set(
      await list(page)
        .locator('tbody tr')
        .evaluateAll((rows) => rows.map((row) => (row as HTMLTableRowElement).cells[1].innerText)),
    ),
  ];
  await expect.poll(async () => (await kinds()).length).toBeGreaterThan(1);
  const bars = page.getByRole('list', { name: 'Expenses by category' });
  const taxes = bars.getByRole('link', { name: 'Property taxes' });
  await inPlace(
    taxes,
    () => taxes.click(),
    async () => {
      await expect(page).toHaveURL(/category=TAXES$/);
      await expect.poll(kinds).toEqual(['Property taxes']);
    },
  );
  const next = page.getByRole('link', { name: 'Next ›' });
  await inPlace(
    next,
    () => next.click(),
    async () => {
      await expect(page).toHaveURL(/category=TAXES&page=2$/);
      await expect(page.getByText(/^11–20 of \d+ expenses$/)).toBeVisible();
      expect(await kinds()).toEqual(['Property taxes']);
    },
  );

  // Not this year's: that one has no taxes yet when it has just begun.
  await page.getByRole('link', { name: '2Y', exact: true }).click();
  await expect(page).toHaveURL(/category=TAXES&period=2Y$/);
  await expect.poll(kinds).toEqual(['Property taxes']);
  await page.getByRole('combobox', { name: 'Property' }).selectOption({ label: 'Maple Court' });
  await expect(page).toHaveURL(/period=2Y&category=TAXES&property=seed-property-maple$/);
  await bars.getByRole('link', { name: 'Property taxes, show all' }).click();
  await expect(page).toHaveURL(/period=2Y&property=seed-property-maple$/);
  await expect.poll(async () => (await kinds()).length).toBeGreaterThan(1);
});

test('the list fits its card, from a small tablet to a desktop', async ({ page }) => {
  await signIn(page);
  await page.goto('/returns');
  const right = async (part: Locator) => {
    const box = (await part.boundingBox())!;
    return box.x + box.width;
  };
  const edit = list(page).getByRole('button', { name: /^Edit/ }).first();
  await expect(edit).toBeVisible();
  for (const width of [1280, 1024, 820, 641]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await right(edit), `Edit at ${width}px`).toBeLessThan(
      await right(page.locator('#expenses')),
    );
  }
});

test('a link opens the form once', async ({ page }) => {
  await signIn(page);
  await page.goto(`/returns?property=${elm}&add=1#expenses`);
  const add = form(page, 'Add expense');
  await expect(add.getByLabel('Property')).toHaveValue(elm);
  await add.getByRole('button', { name: 'Cancel' }).click();
  await expect(add).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/returns\\?property=${elm}#expenses$`));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Expenses', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
