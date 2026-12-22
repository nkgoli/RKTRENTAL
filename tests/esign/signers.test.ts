import { describe, expect, it } from 'vitest';
import {
  emailProblem,
  landlordProblem,
  signingAs,
  tenantProblem,
  type EmailedSigner,
} from '@/lib/esign/signers';

const account = {
  role: 'TENANT',
  organizationId: 'org',
  email: 'alex@example.test',
  passwordHash: 'scrypt$hash',
};
const tenant = { email: 'Alex@example.test ', user: account };

describe('what keeps a tenant from signing', () => {
  it('is having no login of their own, when nobody can be emailed one', () => {
    expect(tenantProblem(tenant, 'org')).toBeNull();
    expect(tenantProblem({ ...tenant, user: null }, 'org')).toBe('No login');
    expect(tenantProblem(tenant, 'elsewhere')).toBe('No login');
    expect(tenantProblem({ ...tenant, user: { ...account, role: 'MANAGER' } }, 'org')).toBe(
      'No login',
    );
  });

  it('is nothing once a login comes with the lease, given an email that is theirs', () => {
    const invites = { invites: true };
    for (const user of [null, { ...account, passwordHash: null }]) {
      expect(tenantProblem({ ...tenant, user }, 'org', invites)).toBeNull();
      expect(tenantProblem({ email: ' ', user }, 'org', invites)).toBe('No email');
      expect(tenantProblem({ ...tenant, user }, 'org', { ...invites, taken: true })).toBe(
        'Email used by another login',
      );
    }
    // The lease goes to the email on file, but this account answers to another.
    const moved = { email: 'new@example.test', user: account };
    expect(tenantProblem(moved, 'org', invites)).toBe('Email differs from their login');
    expect(tenantProblem(moved, 'org')).toBe('Email differs from their login');
  });
});

it('lets the property’s owner or a manager sign for the landlord', () => {
  const owner = { name: 'Olive Owner', email: 'olive@example.test' };
  expect(landlordProblem({ ...owner, role: 'OWNER' }, 'Olive@example.test')).toBeNull();
  expect(landlordProblem({ ...owner, role: 'MANAGER' }, '')).toBeNull();
  expect(landlordProblem({ ...owner, role: 'TENANT' }, '')).toBe('No owner on this property');
  expect(landlordProblem(null, '')).toBe('No owner on this property');
  expect(landlordProblem(owner, 'office@example.test')).toBe(
    'Landlord email is not olive@example.test',
  );
  expect(signingAs('OWNER', 'Olive Owner', 'olive owner ')).toBe('Landlord');
  expect(signingAs('OWNER', 'Olive Owner', 'Harbor Homes')).toBe('Landlord, for Harbor Homes');
});

it('says which email went wrong', () => {
  const to = (name: string, state?: string, problem?: string) =>
    ({
      tenantId: name,
      name,
      mail: state ? { state, at: '2026-12-22T00:00:00.000Z', id: 'mail' } : null,
      ...(problem ? { problem } : {}),
    }) as EmailedSigner;
  expect(emailProblem([])).toBeNull();
  expect(emailProblem([to('Ana', 'sent'), to('Ben', 'kept')])).toBeNull();
  expect(emailProblem([to('Ana', 'sent'), to('Ben', 'failed')])).toBe('The email to Ben failed.');
  expect(emailProblem([to('Ana', 'unsure')])).toBe('The email to Ana may not have arrived.');
  expect(emailProblem([to('Ana')])).toBe('The email to Ana failed.');
  const refused = to('Ana', 'failed');
  refused.mail!.problem = 'The mail server refused the address.';
  expect(emailProblem([refused])).toBe(
    'The email to Ana failed. The mail server refused the address.',
  );
  expect(emailProblem([to('Ana', 'sent', 'Just sent. Try again in a minute.')])).toBe(
    'Just sent. Try again in a minute.',
  );
});
