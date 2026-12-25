// @vitest-environment jsdom
import { act, useRef, useState } from 'react';
import { hydrateRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { afterEach, expect, it } from 'vitest';
import { useEarly } from '@/components/ui/early';

function Report() {
  const form = useRef<HTMLFormElement>(null);
  const [name, setName] = useState('');
  const [soon, setSoon] = useState('later');
  useEarly(form, (early) => {
    setName(String(early.get('name')));
    setSoon(String(early.get('soon')));
  });
  return (
    <form ref={form}>
      <input name="name" value={name} onChange={({ target }) => setName(target.value)} />
      {['later', 'now'].map((value) => (
        <input
          key={value}
          type="radio"
          name="soon"
          value={value}
          checked={soon === value}
          onChange={() => setSoon(value)}
        />
      ))}
      <output>{`${name}: ${soon}`}</output>
    </form>
  );
}

let root: Root | undefined;
afterEach(() => act(async () => root?.unmount()));

it('takes over what a form holds before React is there', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const page = document.body.appendChild(document.createElement('div'));
  page.innerHTML = renderToString(<Report />);
  page.querySelector<HTMLInputElement>('[name=name]')!.value = 'Sam';
  page.querySelector<HTMLInputElement>('[value=now]')!.checked = true;
  await act(async () => {
    root = hydrateRoot(page, <Report />);
  });
  expect(page.querySelector('output')!.textContent).toBe('Sam: now');
  expect(Object.fromEntries(new FormData(page.querySelector('form')!))).toEqual({
    name: 'Sam',
    soon: 'now',
  });
});
