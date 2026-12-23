// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import Module, { createRequire } from 'node:module';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import reactStreamingFix from '../../scripts/react-streaming-fix.mjs';

const require = createRequire(import.meta.url);
const file = require.resolve('next/dist/compiled/react-dom/cjs/react-dom-client.production.js');
const shipped = readFileSync(file, 'utf8');
/** Waits for the page to say something, or long enough to know that it never will. */
async function says(page: HTMLElement, text: string) {
  for (let i = 0; i < 25 && page.textContent !== text; i++)
    await new Promise((done) => setTimeout(done, 20));
}

type Compiled = Module & { _compile(source: string, filename: string): void };
function load(source: string): typeof import('react-dom/client') {
  const loaded = new Module(file) as Compiled;
  loaded.filename = file;
  loaded.paths = require.resolve.paths(path.basename(file)) ?? [];
  loaded._compile(source, file);
  return loaded.exports;
}

/** Moves to a page whose last piece becomes ready just as React gives up waiting for it. */
async function navigate(source: string) {
  const { createRoot } = load(source);
  const React: typeof import('react') = require('next/dist/compiled/react');
  const piece = {
    ready: false,
    then(resolve: () => void) {
      this.ready = true;
      resolve();
    },
  };
  const next = {
    $$typeof: Symbol.for('react.lazy'),
    _payload: piece,
    _init: () => {
      if (piece.ready) return 'next page';
      throw piece;
    },
  } as unknown as React.ReactNode;
  let go = () => {};
  function App() {
    const [moved, setMoved] = React.useState(false);
    go = () => React.startTransition(() => setMoved(true));
    return React.createElement(React.Suspense, null, moved ? next : 'first page');
  }
  const page = document.createElement('main');
  const root = createRoot(page);
  root.render(React.createElement(App));
  await says(page, 'first page');
  expect(page.textContent).toBe('first page');
  go();
  await says(page, 'next page');
  const shown = page.textContent;
  root.unmount();
  return shown;
}

describe('the React the browser gets', () => {
  beforeAll(() => vi.stubEnv('NODE_ENV', 'production'));
  afterAll(() => vi.unstubAllEnvs());

  it('finishes moving to a page that becomes ready while it is drawn', async () => {
    expect(await navigate(reactStreamingFix(shipped))).toBe('next page');
  });

  it('would stay on the first page without the fix', async () => {
    expect(await navigate(shipped)).toBe('first page');
  });

  it('stops the build when React changes, so the fix is looked at again', () => {
    expect(() => reactStreamingFix(reactStreamingFix(shipped))).toThrow('React has changed');
  });
});
