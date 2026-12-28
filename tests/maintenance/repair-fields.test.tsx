// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  LocationField,
  ReporterField,
  VendorContact,
  VendorField,
  reporterAmong,
  reporters,
} from '@/components/maintenance/RepairFields';
import type { RepairBuilding } from '@/lib/maintenance/where';

afterEach(cleanup);

const [alex, sam, kim] = [
  { id: 'alex', name: 'Alex Rivera' },
  { id: 'sam', name: 'Sam Rivera' },
  { id: 'kim', name: 'Kim Lee' },
];
const buildings: RepairBuilding[] = [
  {
    ...{ id: 'elm', name: '18 Elm Street', whole: false },
    homes: [{ id: 'house', name: '18 Elm Street', tenants: [] }],
  },
  {
    ...{ id: 'maple', name: 'Maple Court', whole: true },
    homes: [
      { id: '2a', name: 'Maple Court · Unit 2A', tenants: [kim] },
      { id: '4b', name: 'Maple Court · Unit 4B', tenants: [sam, alex] },
    ],
  },
];
const field = (name: string) => screen.getByLabelText<HTMLSelectElement>(name);
/** What there is to choose, by group. */
const offered = (name: string) =>
  [...field(name).children].map((one) =>
    one instanceof HTMLOptGroupElement
      ? [one.label, ...[...one.children].map(({ textContent }) => textContent)]
      : one.textContent,
  );

describe('the place of a repair', () => {
  it('is a home or all of a building, listed by building', () => {
    const choose = vi.fn();
    render(<LocationField buildings={buildings} value="" choose={choose} />);
    expect(offered('Location')).toEqual([
      'Choose a home',
      '18 Elm Street',
      [
        ...['Maple Court', 'Maple Court · Whole building'],
        ...['Maple Court · Unit 2A', 'Maple Court · Unit 4B'],
      ],
    ]);
    expect(field('Location').value).toBe('');
    fireEvent.change(field('Location'), { target: { value: 'property:maple' } });
    expect(choose).toHaveBeenCalledExactlyOnceWith('property:maple');
  });

  it('stays to choose from when it was put away meanwhile', () => {
    const kept = { value: 'unit:gone', name: 'Oak Row · Unit 1' };
    const { rerender } = render(
      <LocationField buildings={buildings} kept={kept} value="unit:gone" choose={() => {}} />,
    );
    expect(offered('Location').slice(0, 2)).toEqual(['Oak Row · Unit 1', '18 Elm Street']);
    expect(field('Location').selectedOptions[0].textContent).toBe('Oak Row · Unit 1');
    // One that is offered anyway stands there once.
    rerender(
      <LocationField
        buildings={buildings}
        kept={{ value: 'unit:house', name: '18 Elm Street' }}
        value="unit:house"
        choose={() => {}}
        problem="Choose where it is."
      />,
    );
    expect(offered('Location').filter((one) => one === '18 Elm Street')).toHaveLength(1);
    expect(field('Location').getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByRole('alert').textContent).toBe('Choose where it is.');
  });
});

describe('who reported it', () => {
  const show = (place: string, kept?: typeof alex, value = '') =>
    render(
      <ReporterField among={reporters(buildings, place, kept)} value={value} choose={() => {}} />,
    );

  it('is whoever lives there, a neighbor or the manager', () => {
    show('unit:4b');
    expect(offered('Reported by')).toEqual([
      ...['Manager', 'Sam Rivera', 'Alex Rivera'],
      ['Neighbors', 'Kim Lee'],
    ]);
  });

  it('is anybody in the building where it is about all of that', () => {
    show('property:maple');
    expect(offered('Reported by')).toEqual(['Manager', 'Alex Rivera', 'Kim Lee', 'Sam Rivera']);
  });

  it('is only the manager where nobody lives', () => {
    show('unit:house');
    expect(offered('Reported by')).toEqual(['Manager']);
  });

  it('stays, also once they have moved out', () => {
    const olive = { id: 'olive', name: 'Olive Reed' };
    show('unit:2a', olive, 'olive');
    expect(offered('Reported by')).toEqual([
      ...['Manager', 'Olive Reed', 'Kim Lee'],
      ['Neighbors', 'Alex Rivera', 'Sam Rivera'],
    ]);
    // Whoever still lives in the building isn't named twice.
    const among = reporters(buildings, 'unit:2a', alex);
    expect([among.here, among.others]).toEqual([[kim], [alex, sam]]);
    expect(reporterAmong(among, 'sam')).toBe('sam');
    expect(reporterAmong(among, 'olive')).toBe('');
  });
});

describe('who does it', () => {
  const keyline = {
    ...{ id: 'v1', name: 'Keyline Services', trade: 'Locks' },
    ...{ phone: '(512) 555-0142', email: 'office@keyline.example' },
  };
  const brightline = { id: 'v2', name: 'Brightline', trade: null, phone: null, email: null };

  it('is somebody from the list or a new name', () => {
    const choose = vi.fn();
    render(<VendorField vendors={[keyline, brightline]} value="Key" choose={choose} />);
    const input = screen.getByRole<HTMLInputElement>('combobox', { name: 'Vendor' });
    expect([...input.list!.options].map(({ value }) => value)).toEqual([
      ...['Keyline Services', 'Brightline'],
    ]);
    fireEvent.change(input, { target: { value: 'Keyline' } });
    expect(choose).toHaveBeenCalledExactlyOnceWith('Keyline');
  });

  it('can be reached from there', () => {
    const contact = (name: string) =>
      render(<VendorContact vendors={[brightline, keyline]} name={name} />).container;
    const known = contact(' keyline  services');
    expect(known.textContent).toBe('Locks(512) 555-0142office@keyline.example');
    expect([...known.querySelectorAll('a')].map((link) => link.getAttribute('href'))).toEqual([
      ...[expect.stringMatching(/^tel:.*5125550142$/), 'mailto:office@keyline.example'],
    ]);
    // Not an empty box either.
    for (const nobody of ['', 'Keyline', 'Brightline'])
      expect(contact(nobody).childElementCount).toBe(0);
  });
});
