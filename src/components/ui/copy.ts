/**
 * Puts words on the clipboard, and says whether they are there. Plain http addresses have no
 * `navigator.clipboard`, so what browsers did before it is the second try.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const before = document.activeElement;
    const field = document.createElement('textarea');
    field.value = text;
    field.readOnly = true;
    field.style.cssText = 'position:fixed;top:0;opacity:0';
    // Nothing outside an open dialog can be selected.
    (before?.closest('dialog') ?? document.body).append(field);
    field.focus({ preventScroll: true });
    field.setSelectionRange(0, text.length);
    const copied = document.execCommand('copy');
    field.remove();
    if (before instanceof HTMLElement) before.focus({ preventScroll: true });
    return copied;
  }
}
