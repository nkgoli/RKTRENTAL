// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

const found = vi.hoisted(() => vi.fn());
vi.mock('@/lib/applications/invitations', () => ({
  getApplicantInvitation: found,
  invitedHome: () => '2-bed apartment in Austin',
}));
vi.mock('@/components/applications/ApplicantForm', () => ({ ApplicantForm: () => <form /> }));

import ApplyPage from '@/app/apply/[token]/page';
import { company } from '../support/company';

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

it('is open until the day it is then for whoever applies', async () => {
  found.mockResolvedValue({
    ...{ applicantName: 'Ben Ode', applicantEmail: 'ben@example.test', createdBy: 'jordan' },
    ...{ draftName: null, draft: null, submittedAt: null, organization: company() },
    unit: {
      ...{ number: '3A', isImplicit: false },
      property: { name: 'Maple Court', street: '214 Maple Ave', city: 'Austin' },
    },
    // Eight in the evening of January 5 in Chicago.
    expiresAt: new Date('2027-01-06T02:00:00Z'),
  });
  vi.stubEnv('TZ', 'America/Chicago');
  const page = await ApplyPage({ params: Promise.resolve({ token: 'secret' }) });
  // The server doesn't know yet where they are.
  expect(renderToStaticMarkup(page).replace(/<[^>]+>/g, '')).toContain('Open until Jan 6, 2027');
  render(page);
  expect(screen.getByText(/^Open until/).textContent).toBe('Open until Jan 5, 2027');
});
