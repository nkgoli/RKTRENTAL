// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MaintenanceFilters } from '@/components/maintenance/MaintenanceListControls';
afterEach(cleanup);

it('applies status and date changes while retaining scope and resetting pagination', () => {
  render(
    <MaintenanceFilters
      action="/maintenance"
      hidden={{ propertyId: 'property', unitId: 'unit' }}
      query={{ allHistory: true, page: 3 }}
    />,
  );
  const form = screen.getByRole('search', { name: 'Filter repairs' }) as HTMLFormElement;
  form.requestSubmit = vi.fn();
  fireEvent.change(screen.getByLabelText('Filter by status'), { target: { value: 'NEW' } });
  fireEvent.change(screen.getByLabelText('Created from'), { target: { value: '2026-10-01' } });
  expect(form.requestSubmit).toHaveBeenCalledTimes(2);
  const data = new FormData(form);
  expect(data.get('propertyId')).toBe('property');
  expect(data.get('unitId')).toBe('unit');
  expect(data.get('history')).toBe('all');
  expect(data.has('page')).toBe(false);
  expect(screen.queryByRole('button', { name: 'Apply filters' })).toBeNull();
});
