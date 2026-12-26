import { crc32 } from 'node:zlib';

export type ZipEntry = {
  /** With its folder: "Receipts/Invoice.pdf" */
  name: string;
  bytes: Uint8Array;
  at: Date;
};

/** The format has room for this much, unless it is extended. */
const MOST_BYTES = 0xffff_ffff;
const MOST_FILES = 0xffff;

/** The day and the time, to two seconds, in the form of old computers. */
function dosTime(at: Date): number {
  const day = ((at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate();
  const time = (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1);
  return day * 0x1_0000 + time;
}

/** What is said about a file, before it and again in the list at the end. */
function about({ bytes, at }: ZipEntry, name: Buffer): Buffer {
  const fields = Buffer.alloc(26);
  fields.writeUInt16LE(20, 0); // for any program since version 2.0
  fields.writeUInt16LE(0x0800, 2); // the name is in UTF-8
  fields.writeUInt32LE(dosTime(at), 6);
  fields.writeUInt32LE(crc32(bytes), 10);
  fields.writeUInt32LE(bytes.length, 14);
  fields.writeUInt32LE(bytes.length, 18);
  fields.writeUInt16LE(name.length, 22);
  return fields;
}

/**
 * Several files as one. Each is passed on before the next is asked for, so there is never more than one
 * in memory. They are stored as they are: receipts are pictures and PDFs, which don't get any smaller.
 */
export async function* zip(entries: AsyncIterable<ZipEntry>): AsyncGenerator<Buffer> {
  const list: Buffer[] = [];
  let written = 0;
  for await (const entry of entries) {
    const name = Buffer.from(entry.name);
    const fields = about(entry, name);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(written, 10);
    list.push(Buffer.concat([Buffer.from([0x50, 0x4b, 1, 2, 20, 0]), fields, place, name]));
    written += 30 + name.length + entry.bytes.length;
    if (written > MOST_BYTES || list.length > MOST_FILES) throw new Error('Too much for one file');
    yield Buffer.concat([Buffer.from([0x50, 0x4b, 3, 4]), fields, name]);
    yield Buffer.from(entry.bytes);
  }
  const all = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x0605_4b50, 0);
  end.writeUInt16LE(list.length, 8);
  end.writeUInt16LE(list.length, 10);
  end.writeUInt32LE(all.length, 12);
  end.writeUInt32LE(written, 16);
  yield Buffer.concat([all, end]);
}
