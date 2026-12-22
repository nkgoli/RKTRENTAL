/**
 * Build step for the React inside Next 15.5: a piece of a page that becomes ready while React is
 * drawing can go unnoticed, and the page never moves on (a form saves, but looks stuck). React has
 * since fixed this line; the build makes the same change. Delete this with the move to Next 16.
 */
const UNNOTICED =
  /\? 0 === \(executionContext & 2\) && prepareFreshStack\(root, 0\)\s*: \(workInProgressRootPingedLanes \|= pingedLanes\)/;
const NOTED = '(workInProgressRootPingedLanes |= pingedLanes)';

export default function reactStreamingFix(source) {
  if (!UNNOTICED.test(source))
    throw new Error(
      'React has changed. Check whether scripts/react-streaming-fix.mjs is still needed.',
    );
  return source.replace(
    UNNOTICED,
    `? 0 === (executionContext & 2) ? prepareFreshStack(root, 0) : ${NOTED} : ${NOTED}`,
  );
}
