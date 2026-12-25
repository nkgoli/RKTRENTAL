import { expect, test, type Page } from '@playwright/test';
import { applicantWizardFixture } from '../applications/wizard-fixture';
import { fits, openLease, ready, saved, signInTo } from './editor';

const selected = (page: Page) => page.getByRole('list', { name: 'Selected tenants' });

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
      await openLease(page, `unit=${fixture.unitId}&fresh=1`);
      const applicants = page.getByRole('list', { name: 'Applicants' });
      for (const { applicantName } of fixture.pending) {
        await expect(applicants.getByRole('button', { name: applicantName })).toHaveCount(0);
        await expect(
          applicants.getByRole('link', { name: `Review ${applicantName}'s application` }),
        ).toBeVisible();
      }
      await fits(page);
      await applicants.getByRole('button', { name: fixture.name, exact: true }).click();
      await expect(selected(page)).toContainText(fixture.tenantName);
      await expect(selected(page)).not.toContainText(fixture.collision.name);

      // Leaving for the applications keeps the choice just made.
      await page.getByRole('link', { name: 'Applications', exact: true }).focus();
      await page.keyboard.press('Enter');
      await expect(page).toHaveURL(
        new RegExp(`/applications\\?propertyId=${fixture.propertyId}&unitId=${fixture.unitId}$`),
      );
      const drafts = await fixture.drafts();
      expect(drafts).toHaveLength(1);
      expect(drafts[0].data).toMatchObject({
        draft: { tenantIds: [fixture.tenantId], primaryTenantId: fixture.tenantId },
      });
      await page.goto(`/leases/new?draft=${drafts[0].leaseId}`);
      await ready(page);
      await expect(selected(page)).toContainText(fixture.tenantName);
      await saved(page);

      // A link from their application picks the same person.
      await openLease(page, `applicant=${fixture.applicationId}&fresh=1`);
      await expect(selected(page)).toContainText(fixture.tenantName);

      // Someone not promoted yet is never matched by email; the notice leads to their application.
      await openLease(page, `applicant=${unpromoted.id}&fresh=1`);
      await expect(selected(page)).toHaveCount(0);
      await page.getByRole('link', { name: 'Review application', exact: true }).focus();
      await page.keyboard.press('Enter');
      await reviewed();
    } finally {
      await fixture.cleanup();
    }
  });
}
