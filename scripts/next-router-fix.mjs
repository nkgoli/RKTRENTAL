/**
 * Build step for the router inside Next 15.5: a page that was left before it had loaded still
 * arrives, and takes the place of the page that is open by then. Here an answer only counts for the
 * page that asked for it, and a page that is opened again asks again. The router also forgets to
 * leave the page where it is. Next 16 does neither: delete this with the move to it.
 */
const CHANGES = [
  // layout-router.js: a page without content asks for it.
  [
    ['if (lazyData === null) {', 'if (lazyData === null || lazyData.askedBy !== fullTree) {'],
    ['(0, _react.use)(lazyData);', 'lazyData.askedBy = fullTree; (0, _react.use)(lazyData);'],
  ],
  // server-patch-reducer.js: the answer arrives.
  [
    [
      'navigatedAt } = action;\n    const mutable = {};',
      'navigatedAt } = action;\n    if (action.previousTree !== state.tree) return state;\n    const mutable = {};',
    ],
  ],
  // navigate-reducer.js: `scroll={false}` counts too when the menu has loaded the same page ahead.
  [
    [
      'const mutable = {};\n    const { hash } = url;',
      'const mutable = { shouldScroll };\n    const { hash } = url;',
    ],
  ],
];

export default function nextRouterFix(source) {
  const changes = CHANGES.find((lines) => lines.every(([line]) => source.includes(line)));
  if (!changes)
    throw new Error(
      'The router of Next.js has changed. Check whether scripts/next-router-fix.mjs is still needed.',
    );
  return changes.reduce((text, [line, instead]) => text.replace(line, instead), source);
}
