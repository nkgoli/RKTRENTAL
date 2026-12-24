// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Timeline } from '@/app/(manager)/tenants/[id]/Timeline';

afterEach(cleanup);

const entries = (count: number) =>
  Array.from({ length: count }, (_, i) => <li key={i}>Entry {i + 1}</li>);
const shown = () => screen.getAllByRole('listitem').map((item) => item.textContent);

describe('history on the tenant page', () => {
  it('shows the latest five and the rest on request', () => {
    render(<Timeline entries={entries(8)} />);
    expect(shown()).toEqual(['Entry 1', 'Entry 2', 'Entry 3', 'Entry 4', 'Entry 5']);
    fireEvent.click(screen.getByRole('button', { name: 'Show all 8' }));
    expect(shown()).toHaveLength(8);
    fireEvent.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(shown()).toHaveLength(5);
  });

  it('shows six entries at once, because the button would take as much room', () => {
    render(<Timeline entries={entries(6)} />);
    expect(shown()).toHaveLength(6);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
