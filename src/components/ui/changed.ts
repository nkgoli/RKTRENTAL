import { useState } from 'react';

/**
 * Acts on a new value while the page is drawn with it. An effect would draw it the old way first.
 * `act` only sets what the component keeps itself.
 */
export function useChanged<T>(value: T, act: (value: T) => void): void {
  const [seen, setSeen] = useState(value);
  if (Object.is(seen, value)) return;
  setSeen(value);
  act(value);
}
