// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyText } from '@/components/ui/copy';

/** Neither is in jsdom: the first is what browsers have now, the second what they had before. */
const given = (parts: { clipboard?: (text: string) => Promise<void>; command?: () => boolean }) => {
  vi.stubGlobal('navigator', {
    ...(parts.clipboard && { clipboard: { writeText: parts.clipboard } }),
  });
  document.execCommand = vi.fn(parts.command ?? (() => false));
};
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

describe('copying a link', () => {
  it('uses the clipboard', async () => {
    const clipboard = vi.fn(async () => {});
    given({ clipboard });
    expect(await copyText('https://a.example')).toBe(true);
    expect(clipboard).toHaveBeenCalledWith('https://a.example');
    expect(document.execCommand).not.toHaveBeenCalled();
  });

  it('works on a plain http address too, also in a dialog, and leaves nothing behind', async () => {
    document.body.innerHTML = '<dialog open><button>Copy</button></dialog>';
    const button = document.querySelector('button')!;
    button.focus();
    let copied = '';
    given({
      command: () => {
        const field = document.activeElement as HTMLTextAreaElement;
        expect(field.closest('dialog')).toBe(document.querySelector('dialog'));
        copied = field.value.slice(field.selectionStart, field.selectionEnd);
        return true;
      },
    });
    expect(await copyText('https://a.example')).toBe(true);
    expect(copied).toBe('https://a.example');
    expect(document.querySelector('textarea')).toBeNull();
    expect(document.activeElement).toBe(button);
  });

  it('says so when neither works', async () => {
    given({ clipboard: () => Promise.reject(new Error('Not allowed')) });
    expect(await copyText('https://a.example')).toBe(false);
  });
});
