/**
 * Build step for the React inside Next 15.5, which gets two things wrong when a page arrives piece
 * by piece. React has since fixed both; the build makes the same changes. Delete this with the move
 * to Next 16.
 */
const NOTED = '(workInProgressRootPingedLanes |= pingedLanes)';
const CHANGES = [
  // A piece that becomes ready while React is drawing goes unnoticed, and the page never moves on:
  // a form saves, but looks stuck.
  [
    /\? 0 === \(executionContext & 2\) && prepareFreshStack\(root, 0\)\s*: \(workInProgressRootPingedLanes \|= pingedLanes\)/,
    `? 0 === (executionContext & 2) ? prepareFreshStack(root, 0) : ${NOTED} : ${NOTED}`,
  ],
  // React takes over an element, waits for a piece inside it, and then looks for the same element
  // once more. The page that was sent is thrown away and drawn again.
  [
    /case 5:\s*resetHooksOnUnwind\(next\);\s*default:/,
    `case 5:
      resetHooksOnUnwind(next);
      if (next === hydrationParentFiber) {
        popToNextHostParent(next);
        if (!isHydrating) isHydrating = true;
        else if (next.stateNode) nextHydratableInstance = next.stateNode;
      }
    default:`,
  ],
];

export default function reactStreamingFix(source) {
  return CHANGES.reduce((fixed, [fault, fix]) => {
    if (!fault.test(fixed))
      throw new Error(
        'React has changed. Check whether scripts/react-streaming-fix.mjs is still needed.',
      );
    return fixed.replace(fault, () => fix);
  }, source);
}
