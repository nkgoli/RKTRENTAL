/** What an element says, without the explanations behind its ⓘ marks. */
const textOf = (element: Element) => {
  if (!element.querySelector('[role="tooltip"]')) return element.textContent ?? '';
  const copy = element.cloneNode(true) as Element;
  for (const tip of copy.querySelectorAll('[role="tooltip"]')) tip.remove();
  return copy.textContent ?? '';
};

const says = (element: Element, words: string | RegExp) =>
  typeof words === 'string' ? textOf(element) === words : words.test(textOf(element));

/** For getByText: a line like "Maple Court · Unit 4B", whose facts each stand in an element. */
export const line = (words: string | RegExp) => (_text: string, element: Element | null) =>
  element !== null &&
  says(element, words) &&
  ![...element.children].some((child) => says(child, words));

/** The words of a piece of html, without its tags. */
export const wordsOf = (html: string) => html.replace(/<[^>]+>/g, '').replaceAll('\u00a0', ' ');
