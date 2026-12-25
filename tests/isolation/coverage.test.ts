import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';

const filesIn = (folder: string) =>
  readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.tsx?$/.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));

/**
 * Everything that answers somebody has to show that it keeps landlords apart: `keepsLandlordsApart`
 * tries it as every kind of person, with ids of another landlord. Somebody new here writes a case.
 */
it('tries every action and every route with the ids of another landlord', () => {
  const answers = filesIn('src').filter(
    (file) =>
      path.basename(file) === 'route.ts' ||
      /^\W*'use server'/.test(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')),
  );
  expect(answers.length).toBeGreaterThan(60);
  const tests = filesIn('tests/isolation')
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
  const missing = answers
    .map((file) => file.replace(/^src/, '@').replace(/\.tsx?$/, ''))
    .filter((name) => !tests.includes(`'${name}'`));
  expect(missing).toEqual([]);
});
