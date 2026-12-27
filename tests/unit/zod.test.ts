import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { MISSING, z } from '@/lib/zod';

const src = path.resolve(import.meta.dirname, '../../src');
const says = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).error?.issues.map(({ message }) => message);

afterEach(() => vi.unstubAllGlobals());

it('says what is wrong with a value in plain words', () => {
  expect(says(z.number(), undefined)).toEqual([MISSING]);
  expect(says(z.enum(['EMAIL', 'SMS']), undefined)).toEqual([MISSING]);
  expect(says(z.number(), NaN)).toEqual(['Enter a number.']);
  expect(says(z.number().int(), 1.5)).toEqual(['Enter a whole number.']);
  expect(says(z.number().min(0).max(100), -1)).toEqual(['Enter 0 or more.']);
  expect(says(z.number().min(0).max(100), 101)).toEqual(['Enter 100 or less.']);
  expect(says(z.number().positive(), 0)).toEqual(['Enter more than 0.']);
  expect(says(z.number().lt(5), 5)).toEqual(['Enter less than 5.']);
  expect(says(z.enum(['EMAIL', 'SMS']), 'FAX')).toEqual(['Choose one of the options.']);
  expect(says(z.string().trim().min(1).max(3), ' ')).toEqual(['This is empty.']);
  expect(says(z.string().min(2), 'a')).toEqual(['Use 2 characters or more.']);
  expect(says(z.string().max(3), 'abcd')).toEqual(['Use 3 characters or fewer.']);
});

it('leaves the last word to the schema', () => {
  expect(says(z.number().positive('Purchase price must be positive'), 0)).toEqual([
    'Purchase price must be positive',
  ]);
});

it('never makes code out of text, which the pages may not run', () => {
  const made = vi.fn();
  vi.stubGlobal(
    'Function',
    class {
      constructor() {
        made();
      }
    },
  );
  expect(z.object({ rent: z.number() }).strict().parse({ rent: 1 })).toEqual({ rent: 1 });
  expect(made).not.toHaveBeenCalled();
});

it('is set up wherever it is used', () => {
  const past = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter(
    (file) =>
      /\.tsx?$/.test(file) &&
      file !== path.join('lib', 'zod.ts') &&
      /from ['"]zod['"/]/.test(readFileSync(path.join(src, file), 'utf8')),
  );
  expect(past).toEqual([]);
});
