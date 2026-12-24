const says = (element: Element, words: string | RegExp) =>
  typeof words === 'string' ? element.textContent === words : words.test(element.textContent ?? '');

/** For getByText: a line like "Maple Court · Unit 4B", whose facts each stand in an element. */
export const line = (words: string | RegExp) => (_text: string, element: Element | null) =>
  element !== null &&
  says(element, words) &&
  ![...element.children].some((child) => says(child, words));

/** The words of a piece of html, without its tags. */
export const wordsOf = (html: string) => html.replace(/<[^>]+>/g, '');
