import { describe, expect, it } from "vitest"
import type {
  ElementOverride,
  MessageImplementationGuide,
} from "@/core/types/types"
import { flattenFold, foldOverrides, layersOf } from "./overrideFold"

// The fold is the one home of the merge semantics. `projectMig` and
// `mergeOverrides` are tested through it; these pin the fold itself.

const P = "/Doc/Amt"

const mig = (
  name: string,
  override: ElementOverride | undefined
): MessageImplementationGuide => ({
  id: name,
  name,
  version: "1",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: override === undefined ? {} : { [P]: override },
})

const fold = (...overrides: (ElementOverride | undefined)[]) => {
  const chain = overrides.map((ov, i) => mig(`L${i + 1}`, ov))
  return foldOverrides(chain, layersOf(chain))
}

const flat = (...overrides: (ElementOverride | undefined)[]) =>
  flattenFold(fold(...overrides))[P]

describe("layersOf", () => {
  it("numbers the chain from 1, ancestor first", () => {
    const layers = layersOf([mig("Root", {}), mig("Leaf", {})])
    expect(layers.map((l) => [l.name, l.depth, l.key])).toEqual([
      ["Root", 1, "Root:1"],
      ["Leaf", 2, "Leaf:1"],
    ])
  })
})

describe("foldOverrides", () => {
  it("records one touch per layer that carries the key, ancestor first", () => {
    const stack = fold({ maxLength: 35 }, { minOccurs: 1 }, { maxLength: 10 })
      .get(P)!
      .fields.get("maxLength")!
    expect(stack.map((t) => [t.layer.depth, t.value])).toEqual([
      [1, 35],
      [3, 10],
    ])
  })

  it("counts an explicit null as a touch — it is a write, not an absence", () => {
    const stack = fold({ maxLength: 35 }, { maxLength: null })
      .get(P)!
      .fields.get("maxLength")!
    expect(stack.map((t) => t.value)).toEqual([35, null])
  })

  it("keeps every declaration of an added rule, in chain order", () => {
    const declarations = fold(
      { additionalConstraints: { R: { definition: "first" } } },
      { additionalConstraints: { R: { definition: "second" } } }
    )
      .get(P)!
      .added.get("R")!
    expect(
      declarations.map((d) => [d.layer.depth, d.constraint.definition])
    ).toEqual([
      [1, "first"],
      [2, "second"],
    ])
  })

  it("materializes an empty constraint overlay as a touch by its layer", () => {
    const co = fold({ constraintOverrides: { R: {} } })
      .get(P)!
      .overrides.get("R")!
    expect(co.touchedBy.map((l) => l.depth)).toEqual([1])
    expect(co.definition).toEqual([])
    expect(co.disabled).toEqual([])
  })

  it("has no entry for a path no layer overrides", () => {
    expect(fold(undefined, undefined).size).toBe(0)
  })
})

describe("flattenFold", () => {
  it("lets the last touch win per field, and keeps fields only one layer set", () => {
    expect(flat({ maxLength: 35, minOccurs: 1 }, { maxLength: 10 })).toEqual({
      maxLength: 10,
      minOccurs: 1,
    })
  })

  it("keeps a descendant's null over an ancestor's value — key presence, not ??", () => {
    const merged = flat({ maxLength: 35 }, { maxLength: null })
    expect("maxLength" in merged).toBe(true)
    expect(merged.maxLength).toBeNull()
  })

  it("lets a later value replace an earlier null", () => {
    expect(flat({ pattern: null }, { pattern: "[A-Z]+" })).toEqual({
      pattern: "[A-Z]+",
    })
  })

  it("accumulates element annotations per name", () => {
    expect(
      flat(
        { annotations: { Status: "draft", Owner: "epc" } },
        { annotations: { Status: "final" } }
      ).annotations
    ).toEqual({ Status: "final", Owner: "epc" })
  })

  it("unions added rules whole-entry: a redeclaration drops the earlier entry's fields", () => {
    expect(
      flat(
        {
          additionalConstraints: {
            R: { definition: "first", expression: "A", enabled: false },
            Kept: { definition: "kept" },
          },
        },
        { additionalConstraints: { R: { definition: "second" } } }
      ).additionalConstraints
    ).toEqual({ R: { definition: "second" }, Kept: { definition: "kept" } })
  })

  it("merges a constraint overlay per field, null and false preserved", () => {
    expect(
      flat(
        {
          constraintOverrides: {
            R: { definition: "d", expression: "A", disabled: true },
          },
        },
        { constraintOverrides: { R: { expression: null, disabled: false } } }
      ).constraintOverrides
    ).toEqual({ R: { definition: "d", expression: null, disabled: false } })
  })

  it("accumulates overlay annotations per name, a null value kept", () => {
    expect(
      flat(
        {
          constraintOverrides: {
            R: { annotations: { Sev: "warn", Own: "a" } },
          },
        },
        { constraintOverrides: { R: { annotations: { Sev: null } } } }
      ).constraintOverrides
    ).toEqual({ R: { annotations: { Sev: null, Own: "a" } } })
  })

  it("leaves `disabled` absent, not undefined, when the overlay never sets it", () => {
    const { R } = flat({
      constraintOverrides: { R: { definition: "d" } },
    }).constraintOverrides!
    expect("disabled" in R).toBe(false)
  })

  it("prunes a path whose merge comes out empty", () => {
    expect(flattenFold(fold({}, {}))).toEqual({})
  })
})
