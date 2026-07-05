import { describe, expect, it } from "vitest"
import { projectMig } from "@/core/mig/projectMig"
import {
  constraint,
  el,
  messageOf,
} from "@/core/mig/__fixtures__/messageFixture"
import type { MessageImplementationGuide } from "@/core/types/types"
import {
  buildFilter,
  changedPaths,
  collectChanges,
  elementDeltas,
  elementLayerDepths,
  flattenTree,
  type ChangesScope,
} from "./treeModel"

// Pure view-model tests over a two-layer projection: Parent (depth 1) →
// Leaf (depth 2) on a small message.

const MESSAGE = messageOf(
  el("Doc", {}, [
    el("A", {
      baseType: "Text",
      maxLength: 35,
      constraints: [constraint("IsoRule")],
    }),
    el("B", {}, [el("C")]),
    el("D", {
      baseType: "CodeSet",
      codes: [{ codeName: "X", definition: "" }],
    }),
  ])
)

const PARENT: MessageImplementationGuide = {
  id: "parent",
  name: "Parent",
  version: "1",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {
    "/Doc/A": {
      maxLength: 20,
      additionalConstraints: { PRule: { definition: "parent rule" } },
    },
    "/Doc/B": { maxOccurs: 0 },
  },
}

const LEAF: MessageImplementationGuide = {
  id: "leaf",
  name: "Leaf",
  version: "1",
  messageIdentifier: "pacs.008.001.08",
  parent: { kind: "id", id: "parent" },
  elementOverrides: {
    "/Doc/A": { maxLength: 15 },
    "/Doc/D": { minOccurs: 0, allowedValues: null },
  },
}

const projection = () => projectMig(MESSAGE, [PARENT, LEAF])

describe("elementLayerDepths", () => {
  it("collects distinct contributing depths, ascending", () => {
    const p = projection()
    expect(elementLayerDepths(p.byPath.get("/Doc/A")!)).toEqual([1, 2])
    expect(elementLayerDepths(p.byPath.get("/Doc/B")!)).toEqual([1])
    expect(elementLayerDepths(p.byPath.get("/Doc")!)).toEqual([])
  })

  it("ignores constraint-only writes on the element (v1 tint rule)", () => {
    const p = projectMig(MESSAGE, [
      {
        id: "m",
        name: "M",
        version: "1",
        messageIdentifier: "pacs.008.001.08",
        elementOverrides: {
          "/Doc/A": { additionalConstraints: { R: { definition: "" } } },
        },
      },
    ])
    expect(elementLayerDepths(p.byPath.get("/Doc/A")!)).toEqual([])
  })
})

describe("elementDeltas", () => {
  it("summarizes cardinality, facet, list and rule changes", () => {
    const p = projection()
    expect(elementDeltas(p.byPath.get("/Doc/A")!)).toEqual([
      "maxLen 35→15",
      "+1 rule",
    ])
    expect(elementDeltas(p.byPath.get("/Doc/B")!)).toEqual(["[1..1]→[1..0]"])
    // `allowedValues: null` (removed) reads as "any".
    expect(elementDeltas(p.byPath.get("/Doc/D")!)).toEqual([
      "[1..1]→[0..1]",
      "values 1→any",
    ])
    expect(elementDeltas(p.byPath.get("/Doc")!)).toEqual([])
  })
})

describe("buildFilter layer scoping", () => {
  const leafDepth = 2
  const anyField = (scope: ChangesScope) => ({ scope, field: null })

  it("scope 'all' keeps every changed node and its ancestors", () => {
    const p = projection()
    const f = buildFilter(p.root, "", anyField("all"), leafDepth)
    expect([...f.keep].sort()).toEqual([
      "/Doc",
      "/Doc/A",
      "/Doc/A#PRule",
      "/Doc/B",
      "/Doc/D",
    ])
  })

  it("a depth scope keeps only that layer's contributions", () => {
    const p = projection()
    const leafOnly = buildFilter(p.root, "", anyField(leafDepth), leafDepth)
    expect(leafOnly.keep.has("/Doc/D")).toBe(true)
    expect(leafOnly.keep.has("/Doc/A")).toBe(true) // leaf maxLength
    expect(leafOnly.keep.has("/Doc/B")).toBe(false)
    expect(leafOnly.keep.has("/Doc/A#PRule")).toBe(false)

    const parentOnly = buildFilter(p.root, "", anyField(1), leafDepth)
    expect(parentOnly.keep.has("/Doc/B")).toBe(true)
    expect(parentOnly.keep.has("/Doc/A#PRule")).toBe(true)
    expect(parentOnly.keep.has("/Doc/D")).toBe(false)
  })

  it("combines a text query with the change scope", () => {
    const p = projection()
    const f = buildFilter(p.root, "d", anyField("all"), leafDepth)
    // "d" matches Doc and D by name; only D is also changed, Doc is kept as
    // its ancestor.
    expect(f.keep.has("/Doc/D")).toBe(true)
    expect(f.keep.has("/Doc/A")).toBe(false)
  })
})

describe("buildFilter override-state (field) scoping", () => {
  const leafDepth = 2

  it("keeps only elements where the named field is overridden", () => {
    const p = projection()
    const f = buildFilter(
      p.root,
      "",
      { scope: "all", field: "maxLength" },
      leafDepth
    )
    // A is the only element with a maxLength override; Doc is its ancestor.
    expect([...f.keep].sort()).toEqual(["/Doc", "/Doc/A"])
  })

  it("combines the field query with a layer scope", () => {
    const p = projection()
    // The parent set maxOccurs on B; the leaf touched nothing's maxOccurs.
    expect(
      buildFilter(
        p.root,
        "",
        { scope: 1, field: "maxOccurs" },
        leafDepth
      ).keep.has("/Doc/B")
    ).toBe(true)
    expect(
      buildFilter(
        p.root,
        "",
        { scope: leafDepth, field: "maxOccurs" },
        leafDepth
      ).keep.has("/Doc/B")
    ).toBe(false)
  })

  it("never keeps a constraint row for a field query", () => {
    const p = projection()
    const f = buildFilter(
      p.root,
      "",
      { scope: "all", field: "maxLength" },
      leafDepth
    )
    expect(f.keep.has("/Doc/A#PRule")).toBe(false)
  })

  it("finds a cleared (null) override — key presence, not truthiness", () => {
    const p = projection()
    const f = buildFilter(
      p.root,
      "",
      { scope: "all", field: "allowedValues" },
      leafDepth
    )
    expect(f.keep.has("/Doc/D")).toBe(true)
  })
})

describe("collectChanges / changedPaths", () => {
  it("lists every non-ISO entry with values and the winning layer", () => {
    const entries = collectChanges(projection())
    expect(entries).toContainEqual({
      path: "/Doc/A",
      selectPath: "/Doc/A",
      elementName: "A",
      field: "Max length",
      iso: "35",
      effective: "15",
      depth: 2,
    })
    expect(entries).toContainEqual({
      path: "/Doc/A",
      selectPath: "/Doc/A#PRule",
      elementName: "A",
      field: "rule PRule",
      iso: "none",
      effective: "added",
      depth: 1,
    })
    expect(entries).toContainEqual({
      path: "/Doc/D",
      selectPath: "/Doc/D",
      elementName: "D",
      field: "Allowed values",
      iso: "X",
      effective: "removed",
      depth: 2,
    })
  })

  it("changedPaths yields unique select paths in document order", () => {
    expect(changedPaths(projection())).toEqual([
      "/Doc/A",
      "/Doc/A#PRule",
      "/Doc/B",
      "/Doc/D",
    ])
  })
})

describe("flattenTree", () => {
  it("emits rows with chips and deltas, collapsed subtrees omitted", () => {
    const p = projection()
    const rows = flattenTree(p.root, new Set(["/Doc"]), null, false, 2)
    expect(rows.map((r) => r.path)).toEqual([
      "/Doc",
      "/Doc/A",
      "/Doc/B",
      "/Doc/D",
    ])
    const a = rows[1]
    expect(a.kind).toBe("element")
    expect(a.layerDepths).toEqual([1, 2])
    if (a.kind === "element") expect(a.deltas).toContain("maxLen 35→15")
  })
})
