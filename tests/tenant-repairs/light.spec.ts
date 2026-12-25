import { expect, test, type FileChooser, type Page } from '@playwright/test';

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const photo = (name: string, mimeType = 'image/png') => ({ name, mimeType, buffer: PNG });

/** Chooses photos with the button, which opens nothing until the page has loaded its script. */
async function add(page: Page, ...photos: ReturnType<typeof photo>[]) {
  let dialog: FileChooser | undefined;
  await expect(async () => {
    const opened = page.waitForEvent('filechooser', { timeout: 1000 });
    await page.getByRole('button', { name: 'Add photos', exact: true }).click();
    dialog = await opened;
  }).toPass();
  await dialog!.setFiles(photos);
}

test.beforeEach(async ({ page }) => {
  // The browser starts reporting file dialogs once something listens. A key press can come sooner.
  page.on('filechooser', () => {});
  await page.goto('/sign-in');
  await page.getByLabel('Email address').fill('alex.rivera@email.com');
  await page.getByLabel('Password', { exact: true }).fill('AlexDemo#2026');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page).toHaveURL(/\/home$/);
});

for (const width of [1280, 390])
  test(`the report form says what is missing, and works with a keyboard, at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto('/repairs/new');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    const send = page.getByRole('button', { name: 'Send', exact: true });
    // On a phone it stays in reach, however long the form is.
    if (width === 390) await expect(send).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: `test-results/tenant-report-${width}.png`, fullPage: true });

    const text = page.getByRole('textbox', { name: 'What happened?' });
    await text.fill('   ');
    await send.click();
    const water = page.getByRole('radio', { name: 'Water' });
    await expect(water).toBeFocused();
    await expect(page.getByRole('main').getByRole('alert')).toHaveText([
      'Choose what it is.',
      'Describe what happened.',
    ]);
    await expect(text).toHaveAttribute('aria-invalid', 'true');
    await page.keyboard.press('Space');
    await expect(water).toBeChecked();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'Heat' })).toBeChecked();
    await expect(page.getByRole('main').getByRole('alert')).toHaveText(['Describe what happened.']);

    // A room is a free choice, so the text comes right after it.
    await page.keyboard.press('Tab');
    await expect(page.getByRole('radio', { name: 'Kitchen' })).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(text).toBeFocused();
    await text.pressSequentially('No heat');
    await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0);
    await page.keyboard.press('Tab');
    const add = page.getByRole('button', { name: 'Add photos' });
    await expect(add).toBeFocused();
    expect(await add.evaluate((el) => getComputedStyle(el).outlineStyle)).toBe('solid');
    const chooser = page.waitForEvent('filechooser');
    await page.keyboard.press('Enter');
    await (await chooser).setFiles(photo('radiator.png'));
    await expect(page.getByRole('img', { name: 'radiator.png' })).toBeVisible();
  });

test('photos can be taken out again, and the sixth is refused before anything is sent', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/repairs/new');
  await add(page, photo('tap.png'), photo('notes.pdf', 'application/pdf'));
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'notes.pdf isn’t a JPG, PNG or HEIC photo.',
  );
  await page.getByRole('button', { name: 'Remove tap.png', exact: true }).click();
  await expect(page.getByRole('img', { name: 'tap.png' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add photos' })).toBeFocused();

  await add(page, ...Array.from({ length: 6 }, (_, index) => photo(`tap-${index}.png`)));
  await expect(page.getByRole('button', { name: /^Remove tap-/ })).toHaveCount(5);
  await expect(page.getByRole('main').getByRole('alert')).toHaveText(
    'Up to 5 photos. 1 not added.',
  );
  await expect(page.getByRole('button', { name: 'Add more' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/tenant-report-photos.png', fullPage: true });
});

test('what came of it is said on the page it leads to', async ({ page }) => {
  for (const [address, text] of [
    ['/repairs?notice=submitted', 'Repair reported.'],
    ['/repairs?notice=commented', 'Comment added.'],
    ['/repairs?notice=photo-failed', 'a photo could not be uploaded'],
    ['/repairs?notice=comment-failed', 'Write a comment'],
    ['/repairs/new?notice=invalid', 'Choose what it is and describe what happened.'],
    ['/repairs/new?notice=bad-photo', 'Photos must be image files'],
    ['/repairs/new?notice=too-many-photos', 'Add up to 5 photos.'],
  ]) {
    await page.goto(address);
    await expect(page.locator('main .alert')).toContainText(text);
  }
});
