import { expect, test, type Page } from '@playwright/test';
import { applicantWizardFixture } from '../applications/wizard-fixture';
import { fits, next, openBuilder, ready, signInTo } from './builder';

const selected = (page: Page) => page.getByRole('list', { name: 'Selected tenants' });

async function people(page: Page, query: string) {
  await openBuilder(page, `${query}&fresh=1`);
  await next(page, 'Rent');
  await next(page, 'People');
}

for (const width of [1280, 390]) {
  test(`an applicant becomes the tenant they were promoted to at ${width}px`, async ({ page }) => {
    test.setTimeout(120_000);
    const fixture = await applicantWizardFixture(width);
    const unpromoted = fixture.pending[1];
    const reviewed = async () => {
      await expect(page).toHaveURL(
        new RegExp(
          `/applications\\?propertyId=${fixture.propertyId}&unitId=${fixture.unitId}&applicant=${unpromoted.id}#selected-applicant$`,
        ),
      );
      await expect(
        page.locator('#selected-applicant').getByRole('heading', {
          name: unpromoted.applicantName,
          exact: true,
        }),
      ).toBeVisible();
    };
    try {
      await page.setViewportSize({ width, height: 900 });
      await signInTo(page, '/dashboard');

      // Their contact email has changed since, and someone else has the old one.
      await people(page, `unit=${fixture.unitId}`);
      const applicants = page.getByRole('region', { name: 'Applicants for this unit' });
      await applicants.getByRole('checkbox', { name: fixture.name, exact: true }).check();
      await expect(selected(page)).toContainText(fixture.tenantName);
      await expect(selected(page)).not.toContainText(fixture.collision.name);
      for (const { applicantName } of fixture.pending) {
        await expect(applicants.getByRole('checkbox', { name: applicantName })).toHaveCount(0);
        await expect(
          applicants.getByRole('link', { name: `Review ${applicantName}'s application` }),
        ).toBeVisible();
      }
      await fits(page);

      // Leaving to review someone keeps the choice just made.
      await applicants
        .getByRole('link', { name: `Review ${unpromoted.applicantName}'s application` })
        .focus();
      await page.keyboard.press('Enter');
      await reviewed();
      const drafts = await fixture.drafts();
      expect(drafts).toHaveLength(1);
      expect(drafts[0].data).toMatchObject({
        draft: { tenantIds: [fixture.tenantId], primaryTenantId: fixture.tenantId },
      });
      await page.goto(`/leases/new?draft=${drafts[0].leaseId}`);
      await ready(page, 'People');
      await expect(selected(page)).toContainText(fixture.tenantName);
      await expect(page.getByRole('status').first()).toHaveText('Draft saved');

      // A link from their application picks the same person.
      await people(page, `applicant=${fixture.applicationId}`);
      await expect(selected(page)).toContainText(fixture.tenantName);

      // Someone not promoted yet is never matched by email; the notice leads to their application.
      await people(page, `applicant=${unpromoted.id}`);
      await expect(selected(page)).toHaveCount(0);
      await page.getByRole('link', { name: 'Review application', exact: true }).focus();
      await page.keyboard.press('Enter');
      await reviewed();
    } finally {
      await fixture.cleanup();
    }
  });
}
