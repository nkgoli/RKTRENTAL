import { expect, test, type Locator, type Page } from '@playwright/test';
import { updateLeaseTerms } from '../../src/lib/leases/terms';
import { fits, signInTo } from '../lease-create/editor';
import { days, inputDate, shortDate } from '../support/sample-lease';
import {
  db,
  fixtureId,
  organizationId,
  prepareLightFixtures,
  propertyId,
  term,
} from './light-fixtures';

test.describe.configure({ timeout: 60_000 });
const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\n%%EOF\n');
const route = (state: string, tab = 'agreement') =>
  `/leases/${fixtureId(state)}?propertyId=${propertyId}&unitId=${fixtureId(state)}-unit&tab=${tab}`;
const lease = (state: string) => db.lease.findUniqueOrThrow({ where: { id: fixtureId(state) } });
const sections = (page: Page) => page.getByRole('navigation', { name: 'Lease sections' });
const card = (page: Page, name: string) => page.getByRole('region', { name, exact: true });

/** A saved form answers with a real page load, so the page never shows what was there before. */
async function submits(page: Page, button: Locator, saved: string) {
  const result = page.waitForResponse(
    (response) =>
      response.request().resourceType() === 'document' && response.url().includes('/result?'),
  );
  await button.click();
  expect((await result).status()).toBe(303);
  await expect(page).toHaveURL(
    (url) =>
      url.searchParams.get('saved') === saved &&
      url.searchParams.get('tab') === 'agreement' &&
      url.searchParams.get('propertyId') === propertyId,
  );
}

test.beforeAll(prepareLightFixtures);
test.afterAll(() => db.$disconnect());

for (const width of [1280, 390]) {
  test.describe(`${width}px lease page`, () => {
    test.use({ viewport: { width, height: width === 390 ? 844 : 900 } });

    test('its links keep the unit they were opened from', async ({ page }) => {
      await signInTo(page, route('active', 'overview'));
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(
        'Maple Court · Review active',
      );
      const scope = `propertyId=${propertyId}&unitId=light-detail-active-unit`;
      for (const name of ['Agreement', 'Documents', 'Payments', 'Activity', 'Overview']) {
        const link = sections(page).getByRole('link', { name, exact: true });
        await expect(link).toHaveAttribute('href', new RegExp(scope));
        await link.click();
        await expect(link).toHaveAttribute('aria-current', 'page');
        // The chosen section stays in view in the row of sections, however narrow. Its underline
        // overlaps the row's own by a pixel.
        await expect(link).toBeInViewport({ ratio: 0.95 });
        await fits(page);
      }
      for (const name of ['View lease', 'View rent ledger', 'All documents'])
        await expect(page.getByRole('link', { name })).toHaveAttribute('href', new RegExp(scope));
      await page.getByRole('link', { name: /Maple Court leases/ }).click();
      await expect(page).toHaveURL(
        `/properties/${propertyId}/leases?unit=light-detail-active-unit`,
      );
      // An address that names the wrong unit still opens this lease's own.
      await page.goto(`/leases/${fixtureId('active')}?propertyId=wrong&unitId=wrong&tab=payments`);
      await expect(page.getByRole('link', { name: /open unit Payments/ })).toHaveAttribute(
        'href',
        `/properties/${propertyId}/payments?unit=light-detail-active-unit`,
      );
      await expect(page.getByRole('link', { name: 'Record payment' })).toHaveAttribute(
        'href',
        `/leases/light-detail-active?propertyId=${propertyId}&unitId=light-detail-active-unit&tab=payments&record=1`,
      );
    });

    test('terms are checked, saved and shown again', async ({ page }) => {
      await signInTo(page, route('terminate'));
      const terms = card(page, 'Terms');
      const edit = terms.getByRole('button', { name: 'Edit terms', exact: true });
      await edit.click();
      const form = page.getByRole('dialog', { name: 'Edit terms' });
      const end = form.getByLabel('Ends');
      const tooEarly = inputDate(days.before(term.startDate, 1));
      await end.fill(tooEarly);
      await page.route('**/leases/light-detail-terminate?**', async (request) => {
        if (request.request().method() === 'POST')
          await new Promise((resolve) => setTimeout(resolve, 400));
        await request.continue();
      });
      await form.getByRole('button', { name: 'Save' }).click();
      const saving = form.getByRole('button', { name: 'Saving…' });
      await expect(saving).toBeDisabled();
      await expect(saving).toHaveAttribute('aria-busy', 'true');
      const early = form.getByText('This is before it starts.');
      await expect(early).toBeVisible();
      await page.unroute('**/leases/light-detail-terminate?**');
      await expect(end).toHaveValue(tooEarly);
      await expect(end).toHaveAttribute('aria-invalid', 'true');
      await expect(end).toHaveAttribute('aria-describedby', (await early.getAttribute('id'))!);
      await expect(end).toBeFocused();
      await fits(page);

      const rent = width === 390 ? 1925 : 1900;
      await end.fill(inputDate(term.endDate));
      await form.getByLabel('Each month').fill(String(rent));
      await form.getByLabel('Counts from').selectOption({ label: 'The start' });
      await form.getByRole('button', { name: 'Save' }).click();
      // The rent that was charged so far changes with it.
      await expect(form.getByText(/^Owed today: \$[\d,]+ → \$[\d,]+$/)).toBeVisible();
      expect(Number((await lease('terminate')).monthlyRent)).toBe(1850);
      await form.getByRole('button', { name: 'Confirm' }).click();
      await expect(page.getByText('Terms saved')).toBeVisible();
      await expect(form).toBeHidden();
      await expect(edit).toBeFocused();
      expect(Number((await lease('terminate')).monthlyRent)).toBe(rent);
      await expect(terms).toContainText(`$${rent.toLocaleString('en-US')} on the 1st`);
      await updateLeaseTerms(organizationId, fixtureId('terminate'), { monthlyRent: '1850' }, db);
    });

    test('notice is checked, saved and shown again', async ({ page }) => {
      await signInTo(page, route('active'));
      const notice = card(page, 'Notice');
      await notice.getByText(/^(Record|Update) notice$/).click();
      const form = page.getByRole('form', { name: 'Notice and move-out' });
      const save = form.getByRole('button', { name: 'Save' });
      const given = form.getByLabel('Notice given');
      const leaving = form.getByLabel('Planned move-out');
      await given.fill('');
      await save.click();
      await expect(form.getByText('Enter the date notice was given.')).toBeVisible();
      await expect(given).toHaveAttribute('aria-invalid', 'true');
      await given.fill(inputDate(days.ago(1)));
      await leaving.fill(inputDate(days.ago(2)));
      await save.click();
      await expect(
        form.getByText('The move-out date cannot be before the notice date.').first(),
      ).toBeVisible();
      await expect(leaving).toHaveAttribute('aria-invalid', 'true');
      await fits(page);
      await leaving.fill(inputDate(term.endDate));
      await submits(page, save, 'notice');
      await expect(form.getByRole('status')).toHaveText('Notice recorded.');
      expect((await lease('active')).moveOutDate).toEqual(term.endDate);
      await form.getByRole('button', { name: 'Done' }).click();
      await expect(notice).toContainText(shortDate(term.endDate));
      await expect(card(page, 'Lease agreement')).toContainText('The signed deposit is $1,850.');
    });

    test('files are checked, uploaded, corrected, downloaded and deleted', async ({ page }) => {
      await signInTo(page, route('active', 'documents'));
      const uploader = card(page, 'Upload lease document');
      const input = uploader.getByLabel('Choose files');
      const problem = (text: RegExp) => uploader.getByRole('alert').filter({ hasText: text });
      for (const [name, mimeType, buffer, says] of [
        ['blocked.exe', 'application/octet-stream', Buffer.from('blocked'), /not allowed/],
        [
          'too-large.pdf',
          'application/pdf',
          Buffer.alloc(25 * 1024 * 1024 + 1, 65),
          /exceeds the 25 MB limit/,
        ],
        ['mismatch.pdf', 'image/png', Buffer.from('%PDF-1.4'), /does not match extension/],
      ] as const) {
        await input.setInputFiles({ name, mimeType, buffer });
        await expect(problem(says)).toBeVisible();
      }

      // A failed upload is tried again from where it stands.
      const name = `Review document ${width}.pdf`;
      await page.route('**/api/files', (request) =>
        request.fulfill({ status: 500, json: { error: 'Fixture upload failure. Try again.' } }),
      );
      await input.setInputFiles({ name, mimeType: 'application/pdf', buffer: pdf });
      const retry = uploader.getByRole('button', { name: `Retry ${name}` });
      await expect(retry).toBeVisible();
      await page.unroute('**/api/files');
      await retry.click();
      const row = (title: string) => page.getByRole('article').filter({ hasText: title });
      await expect(row(name)).toBeVisible();
      const download = page.waitForEvent('download');
      await row(name)
        .getByRole('link', { name: `Download ${name}` })
        .click();
      expect(await (await download).failure()).toBeNull();
      const href = await row(name)
        .getByRole('link', { name: `Download ${name}` })
        .getAttribute('href');

      await page.getByRole('button', { name: `More for ${name}` }).click();
      await page.getByRole('button', { name: 'Edit', exact: true }).first().click();
      const edit = page.getByRole('dialog', { name: 'Edit file' });
      const title = edit.getByRole('textbox', { name: 'Name' });
      await expect(title).toBeFocused();
      await title.fill('   ');
      await title.press('Enter');
      await expect(edit.getByRole('alert')).toHaveText('Enter a name.');
      await expect(title).toHaveAttribute('aria-invalid', 'true');
      const long = `Review-${width}-${'LongDocumentTitle'.repeat(9)}.pdf`;
      await title.fill(long);
      await edit.getByLabel('Type').selectOption('Addendum');
      await title.press('Enter');
      await expect(edit).toBeHidden();
      await expect(
        page.getByRole('region', { name: 'Addendums' }).getByRole('article'),
      ).toContainText(long);
      const more = page.getByRole('button', { name: `More for ${long}` });
      await expect(more).toBeFocused();
      await fits(page);

      // Cancel is focused first, and a file the server kept stays in the list.
      await more.click();
      const remove = page.getByRole('button', { name: 'Delete', exact: true });
      await remove.first().click();
      const confirm = page.getByRole('dialog', { name: `Delete ${long}?` });
      await expect(confirm.getByRole('button', { name: 'Cancel' })).toBeFocused();
      const endpoint = `**${href!.replace('/download', '')}`;
      await page.route(endpoint, (request) => request.fulfill({ status: 500, body: 'No' }));
      await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(confirm.getByRole('alert')).toHaveText(
        'The file could not be deleted. Try again.',
      );
      await page.unroute(endpoint);
      await confirm.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(row(long)).toHaveCount(0);
      await expect(page.getByText(`${long} deleted`)).toBeVisible();

      await input.setInputFiles(
        [1, 2].map((index) => ({
          name: `Batch ${width}-${index}.pdf`,
          mimeType: 'application/pdf',
          buffer: pdf,
        })),
      );
      for (const index of [1, 2]) await expect(row(`Batch ${width}-${index}.pdf`)).toBeVisible();
    });

    test('an ended lease is quiet, and signing activity names each person', async ({ page }) => {
      await signInTo(page, route('ended', 'documents'));
      await expect(page.getByText('No lease documents yet.')).toBeVisible();
      await sections(page).getByRole('link', { name: 'Activity', exact: true }).click();
      await expect(page.getByText('Lease created', { exact: true })).toBeVisible();
      await page.goto(route('ended'));
      await expect(card(page, 'Terms')).toContainText('$1,850 on the 1st');
      for (const name of ['Edit terms', 'Record notice', 'Activate lease', 'Terminate lease'])
        await expect(page.getByText(name, { exact: true })).toHaveCount(0);

      await page.goto(route('pending', 'activity'));
      await expect(page.getByRole('region', { name: 'Lease summary' })).toContainText(
        'Awaiting signatures',
      );
      for (const text of [
        'Signed · Review signed tenant',
        'Sent for signature · Review awaiting tenant',
        'Declined to sign · Review declined tenant',
      ])
        await expect(page.getByText(text, { exact: true })).toBeVisible();
      await fits(page);
    });
  });
}

test('a draft starts only on a free unit, and ending a lease is asked first', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInTo(page, route('blocked'));
  await expect(page.getByRole('button', { name: 'Terminate lease' })).toHaveCount(0);
  await expect(page.getByText('Record notice', { exact: true })).toHaveCount(0);
  const start = page.getByRole('button', { name: 'Activate lease', exact: true });
  const starting = page.getByRole('dialog', { name: 'Activate this lease?' });
  await start.click();
  await starting.getByRole('button', { name: 'Activate lease', exact: true }).click();
  await expect(starting.getByRole('alert')).toHaveText(
    'This unit already has an active lease during those dates.',
  );
  await page.goto(route('draft'));
  await start.click();
  await submits(
    page,
    starting.getByRole('button', { name: 'Activate lease', exact: true }),
    'activated',
  );
  const summary = page.getByRole('region', { name: 'Lease summary' });
  await expect(summary.getByText('Active', { exact: true })).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Lease activated.' })).toBeVisible();

  await page.goto(route('terminate'));
  const end = page.getByRole('button', { name: 'Terminate lease', exact: true });
  const ending = page.getByRole('dialog', { name: 'Terminate this lease?' });
  await end.click();
  await expect(ending.getByRole('button', { name: 'Cancel', exact: true })).toBeFocused();
  await ending.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(end).toBeFocused();
  expect((await lease('terminate')).status).toBe('ACTIVE');
  await end.click();
  await submits(
    page,
    ending.getByRole('button', { name: 'Terminate lease', exact: true }),
    'terminated',
  );
  await expect(summary.getByText('Terminated', { exact: true })).toBeVisible();
  expect((await lease('terminate')).status).toBe('TERMINATED');
});

test('only a manager reaches a saved result, and only for a lease they have', async ({ page }) => {
  await page.goto('/leases/light-detail-active/result?saved=notice&scope=unit');
  await expect(page).toHaveURL(/\/sign-in\?/);
  await signInTo(page, '/leases');
  const missing = await page.request.get(
    '/leases/not-a-review-lease/result?saved=notice&scope=unit',
  );
  expect(missing.status()).toBe(404);
});
