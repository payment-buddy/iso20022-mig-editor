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
  elementLayerDepths,
  flattenTree,
  rowLayerDepths,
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

  const ruleOnly = () =>
    projectMig(MESSAGE, [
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

  it("ignores constraint-only writes on the element itself", () => {
    const p = ruleOnly()
    expect(elementLayerDepths(p.byPath.get("/Doc/A")!)).toEqual([])
  })

  it("rowLayerDepths folds the element's rules in — they have no row", () => {
    const p = ruleOnly()
    expect(rowLayerDepths(p.byPath.get("/Doc/A")!, 1)).toEqual([1])
    // An untouched ISO rule contributes nothing.
    expect(rowLayerDepths(projection().byPath.get("/Doc")!, 2)).toEqual([])
  })
})

describe("buildFilter layer scoping", () => {
  const leafDepth = 2
  const anyField = (scope: ChangesScope) => ({ scope, field: null })

  it("scope 'all' keeps every changed node and its ancestors", () => {
    const p = projection()
    const f = buildFilter(p.root, "", anyField("all"), leafDepth)
    // Elements only: A's added rule keeps A, never a row of its own.
    expect([...f.keep].sort()).toEqual(["/Doc", "/Doc/A", "/Doc/B", "/Doc/D"])
  })

  it("keeps an element whose only change is a rule, without expanding it", () => {
    const p = projectMig(MESSAGE, [
      {
        ...PARENT,
        elementOverrides: {
          "/Doc/B": { additionalConstraints: { R: { definition: "" } } },
        },
      },
    ])
    const f = buildFilter(p.root, "", anyField("all"), 1)
    expect([...f.keep].sort()).toEqual(["/Doc", "/Doc/B"])
    // B matched in its own right — its unchanged child C isn't revealed.
    expect(f.expand.has("/Doc/B")).toBe(false)
  })

  it("keeps the element of a rule the text query matches by name", () => {
    const p = projection()
    const f = buildFilter(p.root, "PRule", null, leafDepth)
    expect([...f.keep].sort()).toEqual(["/Doc", "/Doc/A"])
  })

  it("a depth scope keeps only that layer's contributions", () => {
    const p = projection()
    const leafOnly = buildFilter(p.root, "", anyField(leafDepth), leafDepth)
    expect(leafOnly.keep.has("/Doc/D")).toBe(true)
    expect(leafOnly.keep.has("/Doc/A")).toBe(true) // leaf maxLength
    expect(leafOnly.keep.has("/Doc/B")).toBe(false)

    const parentOnly = buildFilter(p.root, "", anyField(1), leafDepth)
    expect(parentOnly.keep.has("/Doc/B")).toBe(true)
    expect(parentOnly.keep.has("/Doc/A")).toBe(true)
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

  it("never keeps an element for its rules on a field query", () => {
    // A rule is not a registry field: A's added rule must not keep A when the
    // query names a field A doesn't override.
    const p = projection()
    const f = buildFilter(
      p.root,
      "",
      { scope: "all", field: "minOccurs" },
      leafDepth
    )
    expect(f.keep.has("/Doc/A")).toBe(false)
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
  it("emits element rows only — rules are counted, not listed", () => {
    const p = projection()
    const rows = flattenTree(
      p.root,
      new Set(["/Doc", "/Doc/A"]),
      null,
      false,
      2
    )
    expect(rows.map((r) => r.path)).toEqual([
      "/Doc",
      "/Doc/A",
      "/Doc/B",
      "/Doc/D",
    ])
    const a = rows[1]
    // IsoRule + the parent's PRule; neither makes A expandable.
    expect(a.constraintCount).toBe(2)
    expect(a.hasChildren).toBe(false)
  })

  it("emits rows with chips, collapsed subtrees omitted", () => {
    const p = projection()
    const rows = flattenTree(p.root, new Set(["/Doc"]), null, false, 2)
    expect(rows.map((r) => r.path)).toEqual([
      "/Doc",
      "/Doc/A",
      "/Doc/B",
      "/Doc/D",
    ])
    const a = rows[1]
    expect(a.layerDepths).toEqual([1, 2])
    expect(a.maxOccurs).toBe(1)
  })
})
