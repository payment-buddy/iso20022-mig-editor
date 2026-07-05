// Performance budget for the provenance projection (REFACTORING_PLAN.md
// Stage 2; Stage 3 tightens toward < 100 ms). Same chain shape as
// effectiveMig.perf.test.ts — a 4-deep rulebook chain touching 500 paths —
// but projected against a message tree carrying every one of those paths, so
// the document-order walk and per-node field projection are both exercised.

import { describe, expect, it } from "vitest"
import { projectMig } from "./projectMig"
import { el, messageOf } from "./__fixtures__/messageFixture"
import type {
  ElementOverrides,
  MessageElement,
  MessageImplementationGuide,
} from "@/core/types/types"

const PATHS = 500
const BLOCKS = 25
const CHAIN_DEPTH = 4
const BUDGET_MS = 500

function overridesFor(depth: number): ElementOverrides {
  const out: ElementOverrides = {}
  for (let i = 0; i < PATHS; i++) {
    out[`/Document/Root/Block${i % BLOCKS}/Element${i}`] = {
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

/** A message carrying every overridden path (Document/Root/BlockN/ElementN). */
function buildMessage() {
  const blocks: MessageElement[] = []
  for (let b = 0; b < BLOCKS; b++) {
    const children: MessageElement[] = []
    for (let i = b; i < PATHS; i += BLOCKS) {
      children.push(el(`Element${i}`, { baseType: "Text", maxLength: 100 }))
    }
    blocks.push(el(`Block${b}`, {}, children))
  }
  return messageOf(el("Document", {}, [el("Root", {}, blocks)]))
}

describe("projectMig performance budget", () => {
  it(`projects a ${CHAIN_DEPTH}-deep chain over ${PATHS} elements within ${BUDGET_MS}ms`, () => {
    const message = buildMessage()
    const chain = buildChain()

    // Warm-up run (JIT), then the measured run.
    projectMig(message, chain)
    const start = performance.now()
    const projection = projectMig(message, chain)
    const elapsed = performance.now() - start

    expect(projection.byPath.size).toBe(PATHS + 2 + BLOCKS) // elements + Document/Root + blocks
    const probe = projection.byPath.get("/Document/Root/Block0/Element0")!
    expect(probe.fields.maxLength?.effective).toBe(100 - (CHAIN_DEPTH - 1))
    expect(probe.fields.maxLength?.stack).toHaveLength(CHAIN_DEPTH)
    expect(probe.constraints).toHaveLength(CHAIN_DEPTH) // one added rule per layer

    console.info(`projectMig: ${elapsed.toFixed(1)}ms`)
    expect(elapsed).toBeLessThan(BUDGET_MS)
  })
})
