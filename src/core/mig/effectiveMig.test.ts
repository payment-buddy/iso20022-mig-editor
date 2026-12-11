import { describe, expect, it } from "vitest"
import type { MessageImplementationGuide } from "@/core/types/types"
import { mergeOverrides, resolveParentChain } from "./effectiveMig"

function mig(
  name: string,
  over: Partial<MessageImplementationGuide> = {}
): MessageImplementationGuide {
  return {
    id: name,
    name,
    version: "1",
    messageIdentifier: "pacs.008.001.08",
    elementOverrides: {},
    ...over,
  }
}

describe("resolveParentChain", () => {
  it("orders the chain ancestor-first … leaf-last", () => {
    const gp = mig("GP")
    const parent = mig("P", { parent: { kind: "id", id: "GP" } })
    const leaf = mig("L", { parent: { kind: "id", id: "P" } })
    const { chain, missingParent } = resolveParentChain(leaf, [
      leaf,
      parent,
      gp,
    ])
    expect(chain.map((m) => m.name)).toEqual(["GP", "P", "L"])
    expect(missingParent).toBeUndefined()
  })

  it("flags an unresolved parent and stops below it", () => {
    const leaf = mig("L", { parent: { kind: "key", key: "Missing:9" } })
    const { chain, missingParent } = resolveParentChain(leaf, [leaf])
    expect(chain.map((m) => m.name)).toEqual(["L"])
    expect(missingParent).toEqual({ kind: "key", key: "Missing:9" })
  })

  it("does not loop on a cycle", () => {
    const a = mig("A", { parent: { kind: "id", id: "B" } })
    const b = mig("B", { parent: { kind: "id", id: "A" } })
    const { chain } = resolveParentChain(a, [a, b])
    expect(chain.map((m) => m.name)).toEqual(["B", "A"])
  })
})

describe("mergeOverrides (key-presence, tri-state)", () => {
  const chainOf = (
    ...overrides: MessageImplementationGuide["elementOverrides"][]
  ) => overrides.map((o, i) => mig(`M${i}`, { elementOverrides: o }))

  it("lets a descendant value win, and inherits when the descendant is silent", () => {
    const merged = mergeOverrides(
      chainOf(
        { "/Doc/Amt": { maxLength: 35, minOccurs: 1 } },
        { "/Doc/Amt": { maxLength: 10 } } // overrides maxLength, inherits minOccurs
      )
    )
    expect(merged["/Doc/Amt"]).toEqual({ maxLength: 10, minOccurs: 1 })
  })

  it("preserves a descendant null over an ancestor value (remove the constraint)", () => {
    const merged = mergeOverrides(
      chainOf(
        { "/Doc/Amt": { maxLength: 35 } },
        { "/Doc/Amt": { maxLength: null } }
      )
    )
    expect("maxLength" in merged["/Doc/Amt"]).toBe(true)
    expect(merged["/Doc/Amt"].maxLength).toBeNull()
  })

  it("unions overrides at different paths", () => {
    const merged = mergeOverrides(
      chainOf({ "/Doc/A": { minOccurs: 0 } }, { "/Doc/B": { minOccurs: 0 } })
    )
    expect(Object.keys(merged).sort()).toEqual(["/Doc/A", "/Doc/B"])
  })

  it("accumulates annotation values per name (leaf wins on a clash)", () => {
    const merged = mergeOverrides(
      chainOf(
        { "/Doc/Amt": { annotations: { Owner: "ops", Usage: "old" } } },
        { "/Doc/Amt": { annotations: { Usage: "new" } } }
      )
    )
    expect(merged["/Doc/Amt"].annotations).toEqual({
      Owner: "ops",
      Usage: "new",
    })
  })

  it("unions additional constraints by name (leaf wins on a clash)", () => {
    const merged = mergeOverrides(
      chainOf(
        {
          "/Doc/Amt": {
            additionalConstraints: { A: { definition: "base" } },
          },
        },
        {
          "/Doc/Amt": {
            additionalConstraints: {
              A: { definition: "override" },
              B: { definition: "new" },
            },
          },
        }
      )
    )
    expect(merged["/Doc/Amt"].additionalConstraints).toEqual({
      A: { definition: "override" },
      B: { definition: "new" },
    })
  })

  it("prunes a path whose merged override is empty", () => {
    expect(mergeOverrides(chainOf({ "/Doc/Amt": {} }))).toEqual({})
  })

  it("merges constraintOverrides by name, the leaf field winning by key-presence", () => {
    const merged = mergeOverrides(
      chainOf(
        {
          "/Doc/Amt": { constraintOverrides: { R1: { expression: "a > 0" } } },
        },
        {
          "/Doc/Amt": {
            constraintOverrides: {
              R1: { expression: null },
              R2: { expression: "b" },
            },
          },
        }
      )
    )
    expect("expression" in merged["/Doc/Amt"].constraintOverrides!.R1).toBe(
      true
    )
    expect(merged["/Doc/Amt"].constraintOverrides).toEqual({
      R1: { expression: null },
      R2: { expression: "b" },
    })
  })
})

describe("mergeOverrides over a resolved chain", () => {
  const effectiveOverrides = (
    leaf: MessageImplementationGuide,
    all: MessageImplementationGuide[]
  ) => mergeOverrides(resolveParentChain(leaf, all).chain)

  it("flattens the whole chain, the leaf winning", () => {
    const parent = mig("P", {
      elementOverrides: { "/Doc/Amt": { maxLength: 35, minOccurs: 1 } },
    })
    const leaf = mig("L", {
      parent: { kind: "id", id: "P" },
      elementOverrides: { "/Doc/Amt": { maxLength: 10 } },
    })
    expect(effectiveOverrides(leaf, [leaf, parent])).toEqual({
      "/Doc/Amt": { maxLength: 10, minOccurs: 1 },
    })
  })

  it("returns a root MIG's own overrides unchanged", () => {
    const root = mig("R", {
      elementOverrides: { "/Doc/Amt": { minOccurs: 0 } },
    })
    expect(effectiveOverrides(root, [root])).toEqual({
      "/Doc/Amt": { minOccurs: 0 },
    })
  })

  it("reflects the resolvable part when a parent is not loaded", () => {
    const leaf = mig("L", {
      parent: { kind: "key", key: "EPC:2023" },
      elementOverrides: { "/Doc/Amt": { minOccurs: 0 } },
    })
    expect(effectiveOverrides(leaf, [leaf])).toEqual({
      "/Doc/Amt": { minOccurs: 0 },
    })
  })
})
