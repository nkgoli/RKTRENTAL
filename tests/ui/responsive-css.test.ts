import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const src = path.resolve(import.meta.dirname, '../../src');
const read = (file: string) => readFileSync(path.join(src, file), 'utf8');

/** What stands inside every block of a media query. */
function media(css: string, query: string): string {
  const out: string[] = [];
  for (let from = 0; ;) {
    const at = css.indexOf(`@media ${query}`, from);
    if (at < 0) return out.join('\n');
    const start = css.indexOf('{', at) + 1;
    let end = start;
    for (let depth = 1; depth; end++) depth += css[end] === '{' ? 1 : css[end] === '}' ? -1 : 0;
    out.push(css.slice(start, end - 1));
    from = end;
  }
}

/** Declarations of the first rule whose selector is exactly `selector`. */
function rule(css: string, selector: string): string {
  const found = new RegExp(
    `(?:^|[}\\n])\\s*${selector.replace(/[.()[\]*]/g, '\\$&')}\\s*\\{([^}]*)\\}`,
  );
  const match = found.exec(css);
  if (!match) throw new Error(`rule not found: ${selector}`);
  return match[1];
}

describe('the frame on a phone', () => {
  const css = read('components/shell/shell.module.css');
  const phone = media(css, '(max-width: 900px)');

  it('has its places along the bottom instead of in the bar', () => {
    expect(rule(css, '.tabs')).toMatch(/display:\s*none/);
    expect(rule(phone, '.tabs')).toMatch(/display:\s*(?:grid|flex)/);
    expect(rule(phone, '.tabs')).toMatch(/position:\s*fixed/);
    expect(rule(phone, '.bar .places,\n  .bar .add')).toMatch(/display:\s*none/);
  });

  it('keeps the end of a page above them', () => {
    expect(rule(phone, '.main')).toMatch(/padding-bottom:\s*calc\(.*safe-area-inset-bottom/);
  });
});

it('has balanced braces in every style sheet (no truncated rules)', () => {
  const sheets = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((file) =>
    file.endsWith('.css'),
  );
  expect(sheets.length).toBeGreaterThan(30);
  for (const file of sheets) {
    const css = read(file);
    expect(css.split('{').length, file).toBe(css.split('}').length);
  }
});
