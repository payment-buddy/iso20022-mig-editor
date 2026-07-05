// Effective-MIG merge: flatten a MIG's `parentMIG` chain into one overlay.
//
// A MIG inherits from its parent chain; the **effective** overlay applied to the
// ISO message is the chain merged ancestor → leaf, the leaf winning per field.
// The merge is **key-presence**, not `??`: a
// descendant's explicit `null` ("remove the constraint") must beat an ancestor's
// value — `??` would wrongly treat `null` as absent. Composite fields
// accumulate instead of replacing: `annotations` merge per name,
// `additionalConstraints` union by name (the leaf wins on a clash). Removing an
// inherited annotation value or constraint isn't expressible.
//
// Since Stage 2 those semantics live in one place — `overrideFold.ts`, shared
// with the provenance projection (`projectMig.ts`). What is left here is the
// chain itself: walking `parentMIG` links into a resolved chain, and flattening
// one into the classic effective override map. Consumers that need the *whole*
// effective view build a projection (`projectMig`) from the resolved chain
// instead — that carries provenance, which a flat merge cannot.

import { flattenFold, foldOverrides, layersOf } from "./overrideFold"
import { getMigKey } from "./migKey"
import type {
  ElementOverrides,
  MessageImplementationGuide,
} from "@/core/types/types"

/**
 * Merge the element overrides of a chain (ancestor-first … leaf-last) into one
 * effective map, the leaf winning. Empty merged entries are pruned.
 */
export function mergeOverrides(
  chain: MessageImplementationGuide[]
): ElementOverrides {
  return flattenFold(foldOverrides(chain, layersOf(chain)))
}

/** Resolved parent chain, ancestor-first … leaf-last, plus any unresolved parent key. */
export type ResolvedChain = {
  chain: MessageImplementationGuide[]
  /** A `parentMIG` reference that couldn't be resolved (not loaded) — chain stops below it. */
  missingParent?: string
}

/**
 * Walk `mig`'s `parentMIG` links into a chain, ancestor-first. Stops (without
 * looping) on a cycle, and reports the first parent key that isn't in `allMigs`.
 */
export function resolveParentChain(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[]
): ResolvedChain {
  const byKey = new Map(allMigs.map((m) => [getMigKey(m), m]))
  const chain: MessageImplementationGuide[] = [mig]
  const seen = new Set<string>([getMigKey(mig)])

  let current = mig
  let missingParent: string | undefined
  while (current.parentMIG) {
    const parentKey = current.parentMIG
    if (seen.has(parentKey)) break // cycle guard
    const parent = byKey.get(parentKey)
    if (!parent) {
      missingParent = parentKey
      break
    }
    seen.add(parentKey)
    chain.push(parent)
    current = parent
  }

  chain.reverse()
  return { chain, missingParent }
}

/**
 * `mig`'s whole chain flattened — its ancestors and itself, leaf-last. Used as
 * the inherited baseline when normalizing a MIG that names this one as parent.
 */
export function effectiveOverrides(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[]
): ElementOverrides {
  return mergeOverrides(resolveParentChain(mig, allMigs).chain)
}
