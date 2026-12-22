// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({ save: vi.fn() }));
vi.mock('@/app/(manager)/leases/new/actions', () => ({
  saveLeaseDraftAction: mocks.save,
  startLeaseAction: vi.fn(),
}));
vi.mock('@/app/(manager)/leases/actions', () => ({ deleteDraftLeaseAction: vi.fn() }));
vi.mock('@/components/upload', () => ({ FileUploader: () => <div>Upload files</div> }));

import { LeaseBuilder, type LeaseBuilderProps } from '@/components/lease-builder/LeaseBuilder';
import { STEP } from '@/lib/lease-create/types';
import { browserParts, builderProps, savedAgain, tenant } from './fixture';

const props = (overrides: Partial<LeaseBuilderProps> = {}) =>
  builderProps({
    applicants: [
      {
        id: 'app-promoted',
        name: tenant.name,
        email: tenant.email,
        status: 'Approved',
        tenantId: tenant.id,
      },
      {
        id: 'app-new',
        name: 'Pending Applicant',
        email: 'pending@example.test',
        status: 'Approved',
      },
    ],
    step: STEP.people,
    furthestStep: STEP.people,
    ...overrides,
  });

const scoped = '/applications?propertyId=property-synthetic&unitId=unit-synthetic';
let assign: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.resetAllMocks();
  browserParts();
  mocks.save.mockResolvedValue(savedAgain);
  assign = vi.fn();
  Object.defineProperty(window, 'location', {
    configurable: true,
    value: { ...window.location, assign },
  });
});
afterEach(cleanup);

describe('new people come through Applications', () => {
  it('never links to standalone tenant creation', () => {
    const { container, unmount } = render(<LeaseBuilder {...props()} />);
    expect(container.querySelector('a[href*="/tenants"]')).toBeNull();
    unmount();
    const empty = render(<LeaseBuilder {...props({ tenants: [], applicants: [] })} />);
    expect(empty.container.querySelector('a[href*="/tenants"]')).toBeNull();
    expect(screen.getByText('No tenants yet. Promote an approved applicant.')).toBeTruthy();
  });

  it('scopes Applications links to the property and unit', () => {
    render(<LeaseBuilder {...props()} />);
    expect(
      screen.getByRole('link', { name: 'Review applicants for this unit' }).getAttribute('href'),
    ).toBe(scoped);
    expect(
      screen
        .getByRole('link', { name: "Review Pending Applicant's application" })
        .getAttribute('href'),
    ).toBe(`${scoped}&applicant=app-new#selected-applicant`);
  });

  it('keeps applicants distinct from tenants until promotion', () => {
    render(<LeaseBuilder {...props()} />);
    // The promoted applicant is selectable; the unpromoted one has no checkbox.
    expect(screen.queryByRole('checkbox', { name: /Pending Applicant/ })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: tenant.name }));
    expect(screen.getByRole('button', { name: `Remove ${tenant.name}` })).toBeTruthy();
    // The lease names them at once.
    expect(screen.getByRole('region', { name: 'Lease preview' }).textContent).toContain(
      `Austin, TX 78701 to ${tenant.name}.`,
    );
  });

  it('saves the lease before leaving for Applications', async () => {
    render(<LeaseBuilder {...props()} />);
    fireEvent.click(screen.getByRole('checkbox', { name: tenant.name }));
    fireEvent.click(screen.getByRole('link', { name: 'Review applicants for this unit' }));
    await waitFor(() => expect(assign).toHaveBeenCalledWith(scoped));
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        leaseId: 'draft-synthetic',
        step: STEP.people,
        draft: expect.objectContaining({ tenantIds: [tenant.id], primaryTenantId: tenant.id }),
      }),
    );
  });

  it('asks before leaving when the save fails', async () => {
    mocks.save.mockResolvedValue({ error: 'Could not save.' });
    render(<LeaseBuilder {...props()} />);
    fireEvent.click(screen.getByRole('checkbox', { name: tenant.name }));
    fireEvent.click(screen.getByRole('link', { name: "Review Pending Applicant's application" }));
    expect((await screen.findByRole('alert')).textContent).toContain('Could not save.');
    expect(assign).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('dialog', { name: 'Leave without saving?' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Leave' }));
    expect(assign).toHaveBeenCalledWith(`${scoped}&applicant=app-new#selected-applicant`);
  });

  it('leaves modified clicks to the browser so a new tab keeps the lease open', () => {
    render(<LeaseBuilder {...props()} />);
    fireEvent.click(screen.getByRole('link', { name: 'Review applicants for this unit' }), {
      ctrlKey: true,
    });
    expect(mocks.save).not.toHaveBeenCalled();
    expect(assign).not.toHaveBeenCalled();
  });
});

describe('choosing tenants', () => {
  const crowd = Array.from({ length: 41 }, (_, index) => ({
    id: `t${index}`,
    name: `Tenant ${index}`,
    email: `person${index}@example.test`,
  }));

  it('lists eight matches at most and keeps a chosen one listed', async () => {
    const user = userEvent.setup();
    render(<LeaseBuilder {...props({ tenants: crowd, applicants: [] })} />);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    const search = screen.getByRole('searchbox', { name: 'Search tenants by name or email' });
    await user.type(search, 'Tenant');
    const matches = within(screen.getByRole('group', { name: 'Matching tenants' }));
    expect(matches.getAllByRole('checkbox')).toHaveLength(8);
    expect(matches.getByText('33 more')).toBeTruthy();
    await user.click(matches.getByRole('checkbox', { name: 'Tenant 0' }));
    expect(matches.getByRole('checkbox', { name: 'Tenant 0' })).toHaveProperty('checked', true);
    await user.clear(search);
    expect(screen.getByRole('button', { name: 'Remove Tenant 0' })).toBeTruthy();
  });

  it('adds the only match on Enter and asks who is primary once there are two', async () => {
    const user = userEvent.setup();
    render(<LeaseBuilder {...props({ tenants: crowd, applicants: [] })} />);
    const search = screen.getByRole('searchbox', { name: 'Search tenants by name or email' });
    await user.type(search, 'person7@{Enter}');
    expect(search).toHaveProperty('value', '');
    // One tenant is the primary tenant.
    expect(screen.queryByRole('radio', { name: /Primary tenant/ })).toBeNull();
    await user.type(search, 'person12@{Enter}');
    expect(screen.getByRole('radio', { name: 'Primary tenant: Tenant 7' })).toHaveProperty(
      'checked',
      true,
    );
    await user.click(screen.getByRole('radio', { name: 'Primary tenant: Tenant 12' }));
    // The primary tenant is named first.
    expect(screen.getByRole('region', { name: 'Lease preview' }).textContent).toContain(
      'Tenant 12 and Tenant 7',
    );
    await user.click(screen.getByRole('button', { name: 'Remove Tenant 12' }));
    expect(screen.queryByRole('radio', { name: /Primary tenant/ })).toBeNull();
    expect(screen.getByRole('list', { name: 'Selected tenants' }).textContent).toContain(
      'Tenant 7',
    );
  });

  it('shows a few applicants first', async () => {
    const user = userEvent.setup();
    const applicants = Array.from({ length: 9 }, (_, index) => ({
      id: `a${index}`,
      name: `Applicant ${index}`,
      email: `a${index}@example.test`,
      status: 'Approved',
    }));
    render(<LeaseBuilder {...props({ applicants })} />);
    expect(screen.getAllByText('Approved')).toHaveLength(4);
    await user.click(screen.getByRole('button', { name: 'Show 5 more' }));
    expect(screen.getAllByText('Approved')).toHaveLength(9);
  });
});
