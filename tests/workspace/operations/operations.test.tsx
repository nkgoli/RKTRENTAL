import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { MaintenanceBoardRequest } from '@/lib/maintenance';
import { PropertyMaintenanceList } from '@/components/workspace/panels/operations/PropertyMaintenanceList';

const request = {
  id: 'request-1',
  organizationId: 'org-1',
  propertyId: 'property-1',
  unitId: 'unit-1',
  title: 'Kitchen sink leak',
  description: 'Water is pooling below the sink.',
  priority: 'URGENT',
  status: 'NEW',
  vendorId: null,
  vendorName: null,
  tenantId: null,
  createdAt: new Date('2026-10-12T12:00:00.000Z'),
  updatedAt: new Date('2026-10-12T12:00:00.000Z'),
  completedAt: null,
  property: { id: 'property-1', name: '18 Elm Street' },
  unit: { id: 'unit-1', number: 'Home' },
  vendor: null,
  _count: { photos: 0 },
} as unknown as MaintenanceBoardRequest;

const list = (over: Partial<MaintenanceBoardRequest> = {}) =>
  renderToStaticMarkup(
    <PropertyMaintenanceList
      propertyId="property-1"
      list={{
        ...{ requests: [{ ...request, ...over }], isEmpty: false },
        ...{ total: 1, page: 1, pageCount: 1 },
      }}
      query={{ allHistory: false, page: 1 }}
      createRequestControl={<button type="button">+ New repair</button>}
    />,
  );

describe('property operations panels', () => {
  it('renders a property-scoped maintenance list with status and assignee', () => {
    const html = list();

    expect(html).not.toContain('Maintenance summary');
    expect(html).not.toContain('>Done this week<');
    expect(html).toContain('Kitchen sink leak');
    expect(html).toContain('>New<');
    expect(html).toContain('>Unassigned<');
    expect(html).not.toContain('All properties');
    expect(html).not.toContain('Across ');
    expect(html).not.toContain('kanban');
  });

  it('says where each repair is, and whether there is a photo of it', () => {
    const [home, building] = [list(), list({ unit: null, _count: { photos: 2 } })];
    expect(home).toContain('href="/properties/property-1?unit=unit-1">Home</a>');
    for (const text of ['Whole building', 'Photo attached']) {
      expect(home).not.toContain(text);
      expect(building).toContain(`>${text}<`);
    }
    expect(building).not.toContain('?unit=');
  });
});
