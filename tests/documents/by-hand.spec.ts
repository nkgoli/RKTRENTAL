import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';
import sharp from 'sharp';
import { hashPassword } from '../../src/lib/auth/password';
import { connect } from '../../src/lib/db/connect';
import { activateLease } from '../../src/lib/leases/service';
import { createDraft, createHome } from '../db/home';
import { PASSWORD } from '../homes/office';
import { fits, seen, signInTo } from '../lease-create/editor';
import { rented } from '../leases/rented';

/** Files with the wrong name, in the wrong place, or that should not be there at all. */
const db = connect();
test.afterAll(() => db.$disconnect());

const pdf = (name: string) => ({
  name,
  mimeType: 'application/pdf',
  buffer: Buffer.from('%PDF-1.4\n%%EOF'),
});
const photo = async (name: string, background: string) => ({
  name,
  mimeType: 'image/jpeg',
  buffer: await sharp({ create: { width: 640, height: 480, channels: 3, background } })
    .jpeg()
    .toBuffer(),
});
/** As a person sees it, and as an accessibility check does. */
async function check(page: Page) {
  await seen(page);
  await fits(page);
}
/** A page of its own, once it reacts: a menu or a chosen file would be lost before that. */
async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState('networkidle');
}
/** One thing out of a file's menu. */
async function choose(page: Page, file: string, entry: string) {
  await page.getByRole('button', { name: `More for ${file}` }).click();
  await page.getByRole('button', { name: entry }).and(page.locator(':visible')).click();
}
/** The app says that it is done, and is told that this was read. */
async function told(page: Page, words: string) {
  const dismiss = page.getByRole('button', { name: 'Dismiss' });
  const toast = page.getByRole('status').filter({ hasText: words, has: dismiss });
  await toast.getByRole('button', { name: 'Dismiss' }).click();
  await expect(toast).toHaveCount(0);
}
/** What a link to the file gets for whoever is signed in there. */
const opens = async (page: Page, id: string) =>
  (await page.request.get(`/api/files/${id}/download`)).status();
const idOf = async (organizationId: string, name: string) =>
  (await db.document.findFirstOrThrow({ where: { organizationId, name } })).id;

for (const [width, height] of [
  [1440, 900],
  [390, 844],
])
  test.describe(`files at ${width}px`, () => {
    test.use({ viewport: { width, height } });
    test.describe.configure({ timeout: 60_000 });

    test('get the right name, type and place, and what they show', async ({ page, browser }) => {
      const home = await rented(db);
      const { organizationId, propertyId, unitId } = home;
      await signInTo(page, `/leases/${home.id}?tab=documents`, home.email, PASSWORD);
      const alex = await home.signsIn(browser, { width, height });
      const papers = page.getByRole('region', { name: 'Lease documents' });
      await papers.getByLabel('Type').selectOption('Notice');
      await papers.getByLabel('Choose files').setInputFiles(pdf('Scan 1.pdf'));
      const scan = papers.getByRole('article').filter({ hasText: 'Scan 1.pdf' });
      await expect(scan).toContainText('Notice · ');
      await told(page, 'Scan 1.pdf uploaded');
      const plan = await idOf(organizationId, 'Scan 1.pdf');
      expect(await opens(alex, plan)).toBe(200);
      await check(page);

      // It is the floor plan, and that belongs to the home.
      await choose(page, 'Scan 1.pdf', 'Edit');
      const form = page.getByRole('dialog', { name: 'Edit file' });
      const place = form.getByLabel('Belongs to');
      await expect(place).toHaveValue(`lease:${home.id}`);
      await check(page);
      await form.getByLabel('Name').fill('Grundriß');
      await form.getByLabel('Type').selectOption('Other');
      await place.selectOption('Maple Court · Unit 2A');
      await form.getByRole('button', { name: 'Save' }).click();
      await told(page, 'File saved');
      await expect(scan).toHaveCount(0);
      await expect(page.getByText('No lease documents yet.')).toBeVisible();
      expect(await opens(alex, plan)).toBe(403);
      await open(page, `/documents?unitId=${unitId}`);
      const row = page.locator('[data-document-row]', { hasText: 'Grundriß.pdf' });
      await expect(row).toContainText('Other · ');
      await check(page);

      // The home has it, and photos that say what they show.
      await open(page, `/properties/${propertyId}/media?unit=${unitId}`);
      const files = page.locator('.file');
      await expect(files).toBeVisible();
      await expect(files).toContainText('Grundriß.pdf');
      const photos = page.getByLabel('Unit photos');
      await page
        .getByLabel('Choose files')
        .setInputFiles([await photo('IMG_1.jpg', '#d9c9ae'), await photo('IMG_2.jpg', '#b9c8d6')]);
      await expect(photos.getByRole('img')).toHaveCount(2);
      await choose(page, 'IMG_1.jpg', 'Edit');
      const caption = page.getByRole('dialog', { name: 'Edit photo' });
      await caption.getByLabel(/^Caption/).fill('Kitchen');
      await check(page);
      await caption.getByRole('button', { name: 'Save' }).click();
      await told(page, 'Photo saved');
      await expect(photos).toContainText('Kitchen');
      await expect(photos).not.toContainText('IMG_1.jpg');
      await check(page);
      await alex.reload();
      await expect(alex.getByRole('button', { name: 'View Kitchen' })).toBeVisible();
      await expect(alex.getByRole('button', { name: 'View IMG_2.jpg' })).toBeVisible();

      // One of them shows another home.
      await choose(page, 'IMG_2.jpg', 'Delete');
      const question = page.getByRole('dialog', { name: 'Delete IMG_2.jpg?' });
      await check(page);
      const other = await idOf(organizationId, 'IMG_2.jpg');
      await question.getByRole('button', { name: 'Delete' }).click();
      await expect(photos.getByRole('img')).toHaveCount(1);
      await expect(photos).toBeFocused();
      await told(page, 'IMG_2.jpg deleted');
      expect(await opens(page, other)).toBe(404);
      await alex.reload();
      await expect(alex.getByRole('button', { name: 'View Kitchen' })).toBeVisible();
      await expect(alex.getByRole('button', { name: 'View IMG_2.jpg' })).toHaveCount(0);
      await alex.context().close();
    });

    test('are really gone once they are taken out of the upload box', async ({ page }) => {
      const { organizationId, id, email } = await rented(db);
      await signInTo(page, '/documents', email, PASSWORD);
      const nothing = page.getByRole('heading', { name: 'No documents or photos yet' });
      await nothing.locator('..').getByRole('link', { name: 'Upload files' }).click();
      const upload = page.getByRole('dialog', { name: 'Upload files' });
      await upload.getByLabel('Upload destination').selectOption(id);
      await upload.getByLabel('File type').selectOption('Addendum');
      await upload.getByLabel('Choose files').setInputFiles(pdf('Wrong.pdf'));
      await expect(
        page.getByRole('status').filter({ hasText: 'Wrong.pdf uploaded.' }),
      ).toBeVisible();
      const wrong = await idOf(organizationId, 'Wrong.pdf');

      // It stays where it is until the server has deleted it.
      await page.route(`**/api/files/${wrong}`, (route) => route.abort());
      const remove = upload.getByRole('button', { name: 'Remove Wrong.pdf' });
      await remove.click();
      await expect(upload.getByRole('alert')).toHaveText(
        'The file could not be removed. Try again.',
      );
      await check(page);
      await page.unroute(`**/api/files/${wrong}`);
      await remove.click();
      await expect(remove).toHaveCount(0);
      expect(await opens(page, wrong)).toBe(404);
      await upload.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(page.locator('[data-document-row]')).toHaveCount(0);
      expect(await db.document.count({ where: { organizationId } })).toBe(0);
    });

    test('stay out of the next version of a lease that was sent', async ({ page }) => {
      const { organizationId } = await createHome(db).then(async (home) => {
        const { leaseId } = await createDraft(db, home);
        await activateLease(home.organizationId, leaseId, db);
        return home;
      });
      const { id } = await db.lease.findFirstOrThrow({ where: { organizationId } });
      const email = `morgan-${randomUUID()}@example.test`;
      await db.user.create({
        data: {
          ...{ organizationId, role: 'MANAGER', name: 'Morgan Manager', email },
          passwordHash: await hashPassword(PASSWORD),
        },
      });
      await signInTo(page, `/leases/${id}?tab=documents`, email, PASSWORD);
      const papers = page.getByRole('region', { name: 'Lease documents' });
      await papers.getByLabel('Type').selectOption('Addendum');
      await papers.getByLabel('Choose files').setInputFiles([pdf('Pets.pdf'), pdf('Pool.pdf')]);
      const group = (name: string) => papers.getByRole('region', { name }).getByRole('article');
      await expect(group('Addendums')).toHaveCount(2);

      const signatures = page.getByRole('region', { name: 'Signatures' });
      const agreement = async () => {
        await open(page, `/leases/${id}?tab=agreement`);
        await expect(signatures).toBeVisible();
      };
      const documents = async () => {
        await open(page, `/leases/${id}?tab=documents`);
        await expect(papers).toBeVisible();
      };
      await agreement();
      await signatures.getByRole('button', { name: 'Send for signature' }).click();
      await expect(signatures).toContainText('Awaiting signatures');

      await documents();
      await page.getByRole('button', { name: 'More for Pool.pdf' }).click();
      await expect(
        page
          .getByRole('button', { name: 'Delete Part of the lease' })
          .and(page.locator(':visible')),
      ).toBeDisabled();
      await check(page);
      await page
        .getByRole('button', { name: 'Leave out of the lease' })
        .and(page.locator(':visible'))
        .click();
      const question = page.getByRole('dialog', { name: 'Leave Pool.pdf out of the lease?' });
      await check(page);
      await question.getByRole('button', { name: 'Leave out' }).click();
      await told(page, 'Pool.pdf left out');
      await expect(group('Other files')).toContainText(['Pool.pdf']);
      await expect(group('Other files')).toContainText(['Left out']);
      await expect(group('Addendums')).toHaveCount(1);
      await check(page);

      // The version that is out says something else, so another one goes out.
      await agreement();
      await signatures.getByRole('button', { name: 'Send again' }).click();
      await expect(signatures).toContainText('Awaiting signatures');
      const sent = await db.leaseAgreement.findFirstOrThrow({
        where: { leaseId: id, supersededAt: null },
        include: { files: true },
      });
      expect(sent.version).toBe(2);
      const { addendums } = sent.snapshot as { addendums: { name: string }[] };
      expect(addendums.map(({ name }) => name)).toEqual(['Pets.pdf']);

      await documents();
      await choose(page, 'Pool.pdf', 'Put back in the lease');
      await page
        .getByRole('dialog', { name: 'Put Pool.pdf back in the lease?' })
        .getByRole('button', { name: 'Put back' })
        .click();
      await told(page, 'Pool.pdf put back');
      await expect(group('Addendums')).toHaveCount(2);
    });
  });
