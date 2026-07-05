// Performance baseline (REFACTORING_PLAN.md Stage 0).
//
// Not a micro-benchmark — a generous budget that catches order-of-magnitude
// regressions when the merge is reworked into the provenance-carrying
// projection (Stage 2). The chain and override counts model a realistic
// worst case: a 4-deep rulebook chain each touching hundreds of paths.

import { describe, expect, it } from "vitest"
import { mergeOverrides, resolveParentChain } from "./effectiveMig"
import type {
  ElementOverrides,
  MessageImplementationGuide,
} from "@/core/types/types"

const PATHS = 500
const CHAIN_DEPTH = 4
const BUDGET_MS = 500

function overridesFor(depth: number): ElementOverrides {
  const out: ElementOverrides = {}
  for (let i = 0; i < PATHS; i++) {
    out[`/Document/Root/Block${i % 25}/Element${i}`] = {
      maxLength: 100 - depth,
      ...(i % 3 === 0 ? { pattern: `[A-Z]{${depth},${i % 30}}` } : {}),
      ...(i % 5 === 0
        ? { minOccurs: null, examples: [`ex-${depth}-${i}`] }
        : {}),
      ...(i % 7 === 0
        ? {
            additionalConstraints: {
              [`Rule${depth}`]: { definition: `layer ${depth} rule ${i}` },
            },
            constraintOverrides: {
              IsoRule: { disabled: depth % 2 === 0 },
            },
          }
        : {}),
    }
  }
  return out
}

function buildChain(): MessageImplementationGuide[] {
  const migs: MessageImplementationGuide[] = []
  for (let depth = 0; depth < CHAIN_DEPTH; depth++) {
    migs.push({
      id: `layer${depth}`,
      name: `Layer${depth}`,
      version: "1.0",
      messageIdentifier: "pacs.008.001.08",
      ...(depth > 0
        ? { parent: { kind: "id" as const, id: `layer${depth - 1}` } }
        : {}),
      elementOverrides: overridesFor(depth),
    })
  }
  return migs
}

describe("chain-merge performance baseline", () => {
  it(`merges a ${CHAIN_DEPTH}-deep chain of ${PATHS}-path layers within ${BUDGET_MS}ms`, () => {
    const migs = buildChain()
    const leaf = migs[migs.length - 1]
    const { chain, missingParent } = resolveParentChain(leaf, migs)

    // Warm-up run (JIT), then the measured run.
    mergeOverrides(chain)
    const start = performance.now()
    const merged = mergeOverrides(chain)
    const elapsed = performance.now() - start

    expect(chain).toHaveLength(CHAIN_DEPTH)
    expect(missingParent).toBeUndefined()
    expect(Object.keys(merged)).toHaveLength(PATHS)
    // Leaf wins scalars; composites accumulate across the chain.
    const probe = merged["/Document/Root/Block0/Element0"]
    expect(probe.maxLength).toBe(100 - (CHAIN_DEPTH - 1))
    expect(Object.keys(probe.additionalConstraints ?? {})).toHaveLength(
      CHAIN_DEPTH
    )

    console.info(`chain-merge baseline: ${elapsed.toFixed(1)}ms`)
    expect(elapsed).toBeLessThan(BUDGET_MS)
  })
})
