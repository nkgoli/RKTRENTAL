/** How a building's homes stand on the page: its floors, top one first, as it does on the street. */

/** Wider floors are drawn in more than one row. */
const WIDEST = 6;

/** 2 comes before 10, and 2A before 2B. */
export const byNumber = new Intl.Collator('en-US', { numeric: true, sensitivity: 'base' });

/**
 * "Townhome 1" to "Townhome 8" are 1 to 8 on their tiles: what all share is said by the building. Of
 * one home alone that can't be seen, so only a number goes without the word before it.
 */
export function tileNumbers(numbers: readonly string[]): string[] {
  const words = numbers.map((number) => /^([a-z]{3,}\.?)\s+(\S.*)$/i.exec(number.trim()));
  const shared = words[0]?.[1].toLowerCase();
  const said =
    shared &&
    (words.length === 1
      ? /^\d/.test(words[0]![2])
      : words.every((match) => match?.[1].toLowerCase() === shared));
  return said ? words.map((match) => match![2]) : numbers.map((number) => number.trim());
}

type Unit = {
  id: string;
  number: string;
  isImplicit: boolean;
  propertyId: string;
  property: { name: string };
};

const called = ({ property }: Pick<Unit, 'property'>, no: string) =>
  no ? `${property.name} ${no}` : property.name;

/** What stands on its tile where no other one of its building is mentioned. A house has no number. */
export const homeNo = ({ number, isImplicit }: Pick<Unit, 'number' | 'isImplicit'>): string =>
  isImplicit ? '' : tileNumbers([number])[0];
/** What it is called there. */
export const homeName = (unit: Pick<Unit, 'number' | 'isImplicit' | 'property'>): string =>
  called(unit, homeNo(unit));

/** What an entry is for: "Maple Court", or "Maple Court 4B" where that is one of its homes. */
export const placeName = (of: { propertyName: string; unitNumber: string | null }): string =>
  homeName({
    number: of.unitNumber ?? '',
    isImplicit: of.unitNumber === null,
    property: { name: of.propertyName },
  });

/** What homes are called: "Cedar Row 6", and a house by its own name. By the unit's id. */
export function homeNames(units: readonly Unit[]): Map<string, { no: string; name: string }> {
  const buildings = Map.groupBy(units, ({ propertyId }) => propertyId);
  return new Map(
    [...buildings.values()].flatMap((homes) => {
      const numbers = tileNumbers(homes.map(({ number }) => number));
      return homes.map((home, index) => {
        const no = home.isImplicit ? '' : numbers[index];
        return [home.id, { no, name: called(home, no) }] as const;
      });
    }),
  );
}

/** "3A" is on the third floor and "1204" on the twelfth. "7" says nothing. */
export function floorFromNumber(number: string): number | null {
  const [, letters, digits] = /^(\d{1,2})[a-z]$|^(\d{3,4})$/i.exec(number) ?? [];
  if (letters) return Number(letters);
  return digits ? Math.floor(Number(digits) / 100) : null;
}

export type Placed<T> = T & { row: number; column: number };

export function floorPlan<T extends { no: string; floor: number | null }>(
  homes: readonly T[],
): { columns: number; homes: Placed<T>[] } {
  if (!homes.length) return { columns: 1, homes: [] };
  // The numbers only help where they give a floor for every home that has none of its own.
  const floors = homes.map(({ floor, no }) => floor ?? floorFromNumber(no));
  const known = floors.every((floor) => floor !== null);
  const stacked = [...Map.groupBy(homes, (home) => (known ? floors[homes.indexOf(home)]! : 1))]
    .sort(([a], [b]) => b - a)
    .map(([, floor]) => [...floor].sort((a, b) => byNumber.compare(a.no, b.no)));
  const widest = Math.max(...stacked.map(({ length }) => length));
  const columns = Math.ceil(widest / Math.ceil(widest / WIDEST));
  let row = 0;
  return {
    columns,
    homes: stacked.flatMap((floor) => {
      const rows = Math.ceil(floor.length / columns);
      const placed = floor.map((home, index) => ({
        ...home,
        // Counted from the ground, like the floors themselves.
        row: row + rows - Math.floor(index / columns),
        column: (index % columns) + 1,
      }));
      row += rows;
      return placed.sort((a, b) => a.row - b.row || a.column - b.column);
    }),
  };
}
