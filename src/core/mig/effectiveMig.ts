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
// with the provenance projection (`projectMig.ts`); this module is the
// sanctioned flatten wrapper for merge/serialize call sites until Stage 4.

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

/** Union a per-MIG name list across the chain, ancestor-first, de-duplicated. */
function unionNames(
  chain: MessageImplementationGuide[],
  pick: (m: MessageImplementationGuide) => string[] | undefined
): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const m of chain) {
    for (const name of pick(m) ?? []) {
      if (!seen.has(name)) {
        seen.add(name)
        out.push(name)
      }
    }
  }
  return out
}

export type EffectiveMig = ResolvedChain & {
  /**
   * The flattened MIG — the leaf's identity/metadata with the chain's overrides
   * and annotation names merged in, and **no** `parentMIG`. A computed view for
   * diffing/reporting; not meant to be stored.
   */
  mig: MessageImplementationGuide
}

/**
 * Flatten `mig` and its parent chain into a single effective MIG (the overlay
 * applied to the ISO message). Identity/description come from the leaf; override
 * maps and annotation-name lists are merged across the chain. If a parent isn't
 * loaded, the result reflects the resolvable part and sets `missingParent`.
 */
export function effectiveMig(
  mig: MessageImplementationGuide,
  allMigs: MessageImplementationGuide[]
): EffectiveMig {
  const { chain, missingParent } = resolveParentChain(mig, allMigs)

  const out: MessageImplementationGuide = {
    name: mig.name,
    version: mig.version,
    messageIdentifier: mig.messageIdentifier,
    elementOverrides: mergeOverrides(chain),
  }
  if (mig.description) out.description = mig.description
  const elementNames = unionNames(chain, (m) => m.elementAnnotationNames)
  const constraintNames = unionNames(chain, (m) => m.constraintAnnotationNames)
  if (elementNames.length > 0) out.elementAnnotationNames = elementNames
  if (constraintNames.length > 0)
    out.constraintAnnotationNames = constraintNames

  return { mig: out, chain, missingParent }
}
