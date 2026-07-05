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
// chain itself: walking parent links into a resolved chain, and flattening
// one into the classic effective override map. Consumers that need the *whole*
// effective view build a projection (`projectMig`) from the resolved chain
// instead — that carries provenance, which a flat merge cannot.

import { flattenFold, foldOverrides, layersOf } from "./overrideFold"
import { migsById, migsByKey } from "./migKey"
import type {
  ElementOverrides,
  MessageImplementationGuide,
  ParentRef,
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

/** Resolved parent chain, ancestor-first … leaf-last, plus any unresolved link. */
export type ResolvedChain = {
  chain: MessageImplementationGuide[]
  /** A parent link that couldn't be resolved (not loaded) — chain stops below it. */
  missingParent?: ParentRef
}

/**
 * Walk `mig`'s parent links into a chain, ancestor-first. Stops (without
 * looping) on a cycle, and reports the first link that isn't in `allMigs`.
 */
export function resolveParentChain(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[]
): ResolvedChain {
  const byId = migsById(allMigs)
  const byKey = migsByKey(allMigs)
  const chain: MessageImplementationGuide[] = [mig]
  const seen = new Set<string>([mig.id])

  let current = mig
  let missingParent: ParentRef | undefined
  while (current.parent) {
    const ref = current.parent
    const parent = ref.kind === "id" ? byId.get(ref.id) : byKey.get(ref.key)
    if (!parent) {
      missingParent = ref
      break
    }
    if (seen.has(parent.id)) break // cycle guard
    seen.add(parent.id)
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
