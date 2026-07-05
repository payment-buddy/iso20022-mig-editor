// Bulk subtree edits (spec §3.4): exclude or restore a whole branch in one
// action, as one undo step.
//
// The pair is deliberately **asymmetric**, because the format is:
//
//   - Excluding is one write. ISO's convention is that `maxOccurs: 0` removes
//     the element *and everything beneath it* (`ProjectedExclusion.viaAncestor`
//     is how the projection reads that), so writing 0 on each descendant too
//     would bloat the document without saying anything new. What the action
//     adds over editing the Max occurs field by hand is the name: "exclude this
//     branch" is the intent, and one labelled action beats knowing the
//     convention.
//   - Restoring is a sweep. An over-eager exclusion pass leaves a `maxOccurs: 0`
//     on many separate paths, and clearing them one detail panel at a time is
//     the tedium this exists to remove.
//
// Only this MIG's *own* overrides are touched. An exclusion an ancestor layer
// declared isn't ours to clear — the way out of that is a positive `maxOccurs`
// on this layer, which is an ordinary field edit.

import { clearOverrideField, setOverrideField } from "./overrides"
import type {
  ElementOverrides,
  MessageImplementationGuide,
} from "@/core/types/types"

/**
 * Whether `candidate` is `path` or sits beneath it. Compares on a segment
 * boundary, so `/Doc/Amt` never swallows `/Doc/AmtCcy`.
 */
export function inSubtree(path: string, candidate: string): boolean {
  return candidate === path || candidate.startsWith(path + "/")
}

/** This MIG's own excluding overrides (`maxOccurs: 0`) at or under `path`. */
export function ownExclusions(
  overrides: ElementOverrides,
  path: string
): string[] {
  return Object.keys(overrides)
    .filter((p) => inSubtree(path, p) && overrides[p].maxOccurs === 0)
    .sort()
}

/** Exclude the branch rooted at `path` — one `maxOccurs: 0` (see the header). */
export function excludeSubtree(
  mig: MessageImplementationGuide,
  path: string
): MessageImplementationGuide {
  return setOverrideField(mig, path, "maxOccurs", 0)
}

/**
 * Clear every own excluding override at or under `path`, pruning overrides that
 * empty out. Each cleared field falls back to its inherited-or-ISO baseline, so
 * a branch an ancestor layer also excludes stays excluded — correctly.
 */
export function restoreSubtree(
  mig: MessageImplementationGuide,
  path: string
): MessageImplementationGuide {
  let next = mig
  for (const p of ownExclusions(mig.elementOverrides, path))
    next = clearOverrideField(next, p, "maxOccurs")
  return next
}
