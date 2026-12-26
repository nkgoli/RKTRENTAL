import { crc32 } from 'node:zlib';
import { expect, it } from 'vitest';
import { zip, type ZipEntry } from '@/lib/zip';

const at = new Date('2026-12-26T14:35:58Z');
async function packed(entries: ZipEntry[], seen: string[] = []) {
  async function* read() {
    for (const entry of entries) {
      seen.push(`read ${entry.name}`);
      yield entry;
    }
  }
  const parts: Buffer[] = [];
  for await (const part of zip(read())) {
    seen.push('written');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

/** What a program for ZIP files finds in it: from the end to the list, and from there to each file. */
function unpacked(file: Buffer) {
  const end = file.length - 22;
  expect(file.readUInt32LE(end)).toBe(0x06054b50);
  const count = file.readUInt16LE(end + 10);
  expect(file.readUInt16LE(end + 8)).toBe(count);
  let entry = file.readUInt32LE(end + 16);
  expect(entry + file.readUInt32LE(end + 12)).toBe(end);
  const found: { name: string; text: string; time: number[] }[] = [];
  for (let index = 0; index < count; index++) {
    expect(file.readUInt32LE(entry)).toBe(0x02014b50);
    const length = file.readUInt16LE(entry + 28);
    const name = file.subarray(entry + 46, entry + 46 + length).toString();
    const start = file.readUInt32LE(entry + 42);
    expect(file.readUInt32LE(start)).toBe(0x04034b50);
    // Both places say the same.
    expect(file.subarray(start + 4, start + 30)).toEqual(file.subarray(entry + 6, entry + 32));
    expect(file.subarray(start + 30, start + 30 + length).toString()).toBe(name);
    const size = file.readUInt32LE(entry + 24);
    const bytes = file.subarray(start + 30 + length, start + 30 + length + size);
    expect(file.readUInt32LE(entry + 16)).toBe(crc32(bytes));
    expect(file.readUInt16LE(entry + 8)).toBe(0x0800);
    const [time, day] = [file.readUInt16LE(entry + 12), file.readUInt16LE(entry + 14)];
    found.push({
      name,
      text: bytes.toString(),
      time: [
        (day >> 9) + 1980,
        (day >> 5) & 15,
        day & 31,
        time >> 11,
        (time >> 5) & 63,
        (time & 31) * 2,
      ],
    });
    entry += 46 + length;
  }
  expect(entry).toBe(end);
  return found;
}

it('packs files that can be unpacked again, with their names and dates', async () => {
  const file = await packed([
    { name: 'Receipts/José’s bill.pdf', bytes: Buffer.from('a bill'), at },
    { name: 'empty.csv', bytes: Buffer.alloc(0), at: new Date('2025-02-03T00:00:00Z') },
    { name: 'Costs.csv', bytes: new Uint8Array(Buffer.from('Repairs,120.00\n')), at },
  ]);
  expect(unpacked(file)).toEqual([
    { name: 'Receipts/José’s bill.pdf', text: 'a bill', time: [2026, 12, 26, 14, 35, 58] },
    { name: 'empty.csv', text: '', time: [2025, 2, 3, 0, 0, 0] },
    { name: 'Costs.csv', text: 'Repairs,120.00\n', time: [2026, 12, 26, 14, 35, 58] },
  ]);
  expect(unpacked(await packed([]))).toEqual([]);
});

it('passes each file on before it asks for the next', async () => {
  const seen: string[] = [];
  await packed(
    [
      { name: 'a', bytes: Buffer.from('a'), at },
      { name: 'b', bytes: Buffer.from('b'), at },
    ],
    seen,
  );
  expect(seen).toEqual(['read a', 'written', 'written', 'read b', 'written', 'written', 'written']);
});
