import { splitWording } from '@/lib/lease-create/fields';

/**
 * The editable wording is a flat run of text nodes and field chips. Everything here works in
 * offsets of the stored wording, where a chip is as long as its {{key}}, so the caret and the
 * text never disagree about where they are.
 */

/** Gives the caret somewhere to stand beside a chip; never part of the wording. */
const GAP = '\u200B';

export type ChipLook = {
  text: string;
  /** Filled in by the lease, by the wording's own values, or still to fill in. */
  tone: 'lease' | 'value' | 'blank';
  /** What the control in use sets. */
  at?: boolean;
};

const visible = (data: string) => data.replaceAll(GAP, '');

/** The wording a DOM subtree holds. Browsers add <br> as a placeholder, so it is ignored. */
export function readWording(root: Node): string {
  let out = '';
  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) out += (node as Text).data;
    else if (node instanceof HTMLElement && node.dataset.field) out += `{{${node.dataset.field}}}`;
    else {
      // A browser that splits a paragraph on its own still means a new line.
      if (
        node instanceof HTMLElement &&
        /^(DIV|P)$/.test(node.tagName) &&
        out &&
        !out.endsWith('\n')
      )
        out += '\n';
      node.childNodes.forEach(walk);
    }
  };
  root.childNodes.forEach(walk);
  return visible(out).replaceAll('\u00A0', ' ');
}

function paintChip(chip: HTMLElement, look: ChipLook) {
  if (chip.textContent !== look.text) chip.textContent = look.text;
  if (chip.dataset.tone !== look.tone) chip.dataset.tone = look.tone;
  chip.toggleAttribute('data-at', Boolean(look.at));
  // Short names and values stay on one line; a sentence has to wrap.
  chip.toggleAttribute('data-long', look.text.length > 32);
}

/** Replaces the contents with `value`. */
export function paintWording(
  root: HTMLElement,
  value: string,
  look: (key: string) => ChipLook,
  chipClass = '',
) {
  const parts = splitWording(value);
  const nodes: Node[] = [];
  const text = (part: (typeof parts)[number] | undefined) =>
    part && 'text' in part ? part.text : '';
  parts.forEach((part, index) => {
    if ('text' in part) {
      nodes.push(document.createTextNode(part.text));
      return;
    }
    const before = text(parts[index - 1]);
    if (!before || before.endsWith('\n')) nodes.push(document.createTextNode(GAP));
    const chip = document.createElement('span');
    chip.className = chipClass;
    chip.setAttribute('contenteditable', 'false');
    chip.dataset.field = part.key;
    paintChip(chip, look(part.key));
    nodes.push(chip);
    const after = text(parts[index + 1]);
    if (!after || after.startsWith('\n')) nodes.push(document.createTextNode(GAP));
  });
  // A trailing line break shows only when something follows it.
  if (value.endsWith('\n')) nodes.push(document.createTextNode(GAP));
  root.replaceChildren(...nodes);
}

/** Updates chip text and color in place, leaving the caret alone. */
export function repaintChips(root: HTMLElement, look: (key: string) => ChipLook) {
  for (const chip of root.querySelectorAll<HTMLElement>('[data-field]'))
    paintChip(chip, look(chip.dataset.field!));
}

/** Where a DOM position falls in the wording. */
export function wordingOffset(root: HTMLElement, node: Node, offset: number): number {
  const range = document.createRange();
  range.selectNodeContents(root);
  range.setEnd(node, offset);
  return readWording(range.cloneContents()).length;
}

/** The DOM position for an offset in the wording. */
export function wordingPosition(root: HTMLElement, offset: number): [Node, number] {
  let left = Math.max(0, offset);
  let last: [Node, number] = [root, 0];
  const children = Array.from(root.childNodes);
  for (const [index, child] of children.entries()) {
    if (child.nodeType === Node.TEXT_NODE) {
      const { data } = child as Text;
      const size = visible(data).length;
      if (left <= size) {
        let at = 0;
        for (let seen = 0; at < data.length && (seen < left || data[at] === GAP); at++)
          if (data[at] !== GAP) seen++;
        return [child, at];
      }
      left -= size;
      last = [child, data.length];
    } else {
      const holder = document.createElement('div');
      holder.append(child.cloneNode(true));
      const size = readWording(holder).length;
      if (left < size) return [root, index];
      left -= size;
      last = [root, index + 1];
    }
  }
  return last;
}

export type WordingSelection = { start: number; end: number };

/** The current selection inside the editor, or null when it is somewhere else. */
export function wordingSelection(root: HTMLElement): WordingSelection | null {
  const selection = root.ownerDocument.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  return {
    start: wordingOffset(root, range.startContainer, range.startOffset),
    end: wordingOffset(root, range.endContainer, range.endOffset),
  };
}

export function selectWording(root: HTMLElement, start: number, end = start) {
  const selection = root.ownerDocument.getSelection();
  if (!selection) return;
  const range = root.ownerDocument.createRange();
  range.setStart(...wordingPosition(root, start));
  range.setEnd(...wordingPosition(root, end));
  selection.removeAllRanges();
  selection.addRange(range);
}

const TOKEN_BEFORE = /\{\{[a-z][a-z0-9_]*\}\}$/;
const TOKEN_AFTER = /^\{\{[a-z][a-z0-9_]*\}\}/;

/** Length of the character or whole field that ends at `offset`. */
export function stepBefore(value: string, offset: number): number {
  const text = value.slice(0, offset);
  const field = TOKEN_BEFORE.exec(text);
  if (field) return field[0].length;
  return Array.from(text).at(-1)?.length ?? 0;
}

/** Length of the character or whole field that starts at `offset`. */
export function stepAfter(value: string, offset: number): number {
  const text = value.slice(offset);
  const field = TOKEN_AFTER.exec(text);
  if (field) return field[0].length;
  return Array.from(text.slice(0, 2))[0]?.length ?? 0;
}

/** True when the caret sits against a chip, where browsers disagree about what a key does. */
export const besideField = (value: string, offset: number): boolean =>
  TOKEN_BEFORE.test(value.slice(0, offset)) || TOKEN_AFTER.test(value.slice(offset));

/** Where the caret belongs after `next` replaces `previous` from outside, such as an undo. */
export function changeEnd(previous: string, next: string): number {
  const most = Math.min(previous.length, next.length);
  let tail = 0;
  while (tail < most && previous.at(-1 - tail) === next.at(-1 - tail)) tail++;
  let head = 0;
  while (head < most - tail && previous[head] === next[head]) head++;
  return Math.max(head, next.length - tail);
}
