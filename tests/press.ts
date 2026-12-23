import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * Presses a button like a person would: once it is there and not greyed out. Until the answer to the
 * last press is in, it is off or says something like "Saving…".
 */
export async function pressButton(name: string | RegExp, box?: HTMLElement) {
  const inside = box ? within(box) : screen;
  const button = await waitFor(() => {
    const found = inside.getByRole<HTMLButtonElement>('button', { name, hidden: !!box });
    if (found.disabled) throw new Error(`"${found.textContent}" is greyed out.`);
    return found;
  });
  await userEvent.click(button);
}
