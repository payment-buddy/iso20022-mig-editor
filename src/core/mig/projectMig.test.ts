import { describe, expect, it, vi } from "vitest"
import { fieldValue, FIELD_KEYS } from "@/core/model/fields"
import { mergeOverrides } from "./effectiveMig"
import { buildPathOrder } from "./serializeMig"
import {
  flattenOverridesBelow,
  projectMig,
  projectedBelow,
  touchedAt,
} from "./projectMig"
import { constraint, el, messageOf } from "./__fixtures__/messageFixture"
import type { MessageImplementationGuide } from "@/core/types/types"

// A miniature pacs.008 shape. Ustrd carries an ISO rule (with annotations) and
// text facets so constraint overlays and the length fallback are exercised.
const ROOT = el("Document", {}, [
  el("GrpHdr", {}, [
    el("MsgId", { baseType: "Text", maxLength: 35 }),
    el("CreDtTm"),
  ]),
  el("CdtTrfTxInf", {}, [
    el("ChrgBr", {
      baseType: "CodeSet",
      codes: [
        { codeName: "DEBT", definition: "" },
        { codeName: "CRED", definition: "" },
        { codeName: "SHAR", definition: "" },
      ],
    }),
    el("RmtInf", {}, [
      el("Ustrd", {
        baseType: "Text",
        length: 140,
        constraints: [
          constraint("IsoRule", {
            expression: "count(Ustrd) <= 1",
            annotations: { Severity: "warn" },
          }),
        ],
      }),
    ]),
  ]),
])

const MESSAGE = messageOf(ROOT)

const P = {
  msgId: "/Document/GrpHdr/MsgId",
  creDtTm: "/Document/GrpHdr/CreDtTm",
  chrgBr: "/Document/CdtTrfTxInf/ChrgBr",
  rmtInf: "/Document/CdtTrfTxInf/RmtInf",
  ustrd: "/Document/CdtTrfTxInf/RmtInf/Ustrd",
}

// Three layers: EPC (root ancestor) → CSM → Bank (leaf).
const EPC: MessageImplementationGuide = {
  id: "epc",
  name: "EPC",
  version: "2023",
  messageIdentifier: "pacs.008.001.08",
  elementAnnotationNames: ["Status"],
  elementOverrides: {
    [P.ustrd]: {
      maxLength: 70,
      annotations: { Status: "epc" },
      additionalConstraints: {
        // Declared disabled here; CSM's redeclaration drops the flag (v1
        // whole-entry union quirk).
        R1: { definition: "EPC rule", enabled: false },
      },
      constraintOverrides: {
        IsoRule: { disabled: true, annotations: { Severity: "error" } },
      },
    },
    [P.creDtTm]: { maxOccurs: 0 },
    [P.chrgBr]: { allowedValues: ["SHAR"] },
    "/Not/In/Schema": { definition: "orphan" },
  },
}

const CSM: MessageImplementationGuide = {
  id: "csm",
  name: "CSM",
  version: "1.2",
  messageIdentifier: "pacs.008.001.08",
  parent: { kind: "id", id: "epc" },
  elementOverrides: {
    [P.ustrd]: {
      maxLength: 140,
      additionalConstraints: {
        R1: { definition: "CSM rule", expression: "len(Ustrd) > 0" },
      },
      constraintOverrides: { IsoRule: { disabled: false } },
    },
    [P.chrgBr]: { allowedValues: null }, // remove EPC's restriction
  },
}

const BANK: MessageImplementationGuide = {
  id: "bank",
  name: "Bank",
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  parent: { kind: "id", id: "csm" },
  elementOverrides: {
    [P.msgId]: { pattern: "[A-Z]+", definition: null },
    [P.rmtInf]: { maxOccurs: 0 },
    [P.ustrd]: {
      annotations: { Status: "bank" },
      constraintOverrides: {
        IsoRule: { annotations: { Severity: null } },
        R1: { disabled: true },
      },
    },
  },
}

const CHAIN = [EPC, CSM, BANK]

const projection = () => projectMig(MESSAGE, CHAIN)

describe("projectMig — provenance", () => {
  it("stacks field touches ancestor-first and the last one wins", () => {
    const p = projection().byPath.get(P.ustrd)!.fields.maxLength!
    expect(p.iso).toBe(140) // length → maxLength fallback
    expect(p.stack.map((t) => [t.layer.name, t.value])).toEqual([
      ["EPC", 70],
      ["CSM", 140],
    ])
    expect(p.effective).toBe(140)
    expect(p.state).toBe("set")
    expect(p.source?.name).toBe("CSM")
    expect(p.source?.depth).toBe(2)
  })

  it("an explicit null projects as state 'removed'", () => {
    const p = projection().byPath.get(P.chrgBr)!.fields.allowedValues!
    expect(p.iso).toEqual(["DEBT", "CRED", "SHAR"])
    expect(p.effective).toBeNull()
    expect(p.state).toBe("removed")
    expect(p.source?.name).toBe("CSM")

    const def = projection().byPath.get(P.msgId)!.fields.definition!
    expect(def.state).toBe("removed")
    expect(def.source?.name).toBe("Bank")
  })

  it("untouched applicable fields project as state 'iso'", () => {
    const p = projection().byPath.get(P.msgId)!.fields.maxLength!
    expect(p).toMatchObject({
      iso: 35,
      effective: 35,
      state: "iso",
      source: null,
      stack: [],
    })
  })

  it("projectedBelow yields the reset baseline; touchedAt spots the leaf", () => {
    const proj = projection()
    const ustrd = proj.byPath.get(P.ustrd)!

    const status = ustrd.annotations.Status
    expect(status.effective).toBe("bank")
    expect(touchedAt(status, proj.leafDepth)).toBe(true)
    expect(projectedBelow(status, proj.leafDepth)).toMatchObject({
      value: "epc",
      source: { name: "EPC" },
    })

    const maxLength = ustrd.fields.maxLength!
    expect(touchedAt(maxLength, proj.leafDepth)).toBe(false)
    expect(projectedBelow(maxLength, proj.leafDepth).value).toBe(140)
    // Below everything → the ISO baseline.
    expect(projectedBelow(maxLength, 1)).toMatchObject({
      value: 140,
      state: "iso",
      source: null,
    })
  })

  it("normalizes disable/re-enable into one stacked Projected", () => {
    const ustrd = projection().byPath.get(P.ustrd)!
    const iso = ustrd.constraints.find((c) => c.name === "IsoRule")!
    expect(iso.origin).toBe("standard")
    expect(iso.declaredBy).toBeNull()
    expect(iso.disabled.stack.map((t) => [t.layer.name, t.value])).toEqual([
      ["EPC", true],
      ["CSM", false],
    ])
    expect(iso.disabled.effective).toBe(false) // CSM re-enabled it
    expect(iso.disabled.source?.name).toBe("CSM")
  })

  it("overlays constraint annotations per name, null clearing in force", () => {
    const ustrd = projection().byPath.get(P.ustrd)!
    const iso = ustrd.constraints.find((c) => c.name === "IsoRule")!
    const severity = iso.annotations.Severity
    expect(severity.iso).toBe("warn")
    expect(severity.stack.map((t) => [t.layer.name, t.value])).toEqual([
      ["EPC", "error"],
      ["Bank", null],
    ])
    expect(severity.state).toBe("removed")
  })

  it("pins the whole-entry union quirk with attribution", () => {
    const proj = projection()
    const r1 = proj.byPath
      .get(P.ustrd)!
      .constraints.find((c) => c.name === "R1")!
    expect(r1.origin).toBe("additional")
    // CSM's redeclaration is in force — EPC's enabled:false is gone with it.
    expect(r1.declaredBy?.name).toBe("CSM")
    expect(r1.definition.effective).toBe("CSM rule")
    expect(r1.expression.effective).toBe("len(Ustrd) > 0")
    // …but Bank's constraintOverrides disable applies on top.
    expect(r1.disabled.effective).toBe(true)
    expect(r1.disabled.source?.name).toBe("Bank")
  })

  it("records added-constraint declarations as layer touches", () => {
    const proj = projection()
    const r1 = proj.byPath
      .get(P.ustrd)!
      .constraints.find((c) => c.name === "R1")!
    // An added rule has no ISO baseline; the declaration history is the stack.
    expect(r1.definition.iso).toBeNull()
    expect(r1.definition.stack.map((t) => [t.layer.name, t.value])).toEqual([
      ["EPC", "EPC rule"],
      ["CSM", "CSM rule"],
    ])
    expect(r1.definition.source?.name).toBe("CSM")
    // The blame baseline below CSM is EPC's declaration, and below EPC nothing.
    expect(projectedBelow(r1.definition, 2)).toMatchObject({
      value: "EPC rule",
      source: { name: "EPC" },
    })
    expect(projectedBelow(r1.definition, 1)).toMatchObject({
      value: null,
      state: "iso",
    })
    // EPC declared no expression; CSM's redeclaration set one.
    expect(r1.expression.stack.map((t) => [t.layer.name, t.value])).toEqual([
      ["EPC", null],
      ["CSM", "len(Ustrd) > 0"],
    ])
  })

  it("keeps disabled attribution on the declaration when an overlay cannot re-enable", () => {
    // The v1 OR: a declaration's own enabled:false wins over an overlay's
    // disabled:false — the source must stay the declaring layer, not the
    // layer that tried to re-enable.
    const declarer: MessageImplementationGuide = {
      id: "declarer",
      name: "Declarer",
      version: "1",
      messageIdentifier: "pacs.008.001.08",
      elementOverrides: {
        [P.msgId]: {
          additionalConstraints: { Off: { definition: "off", enabled: false } },
        },
      },
    }
    const enabler: MessageImplementationGuide = {
      id: "enabler",
      name: "Enabler",
      version: "1",
      messageIdentifier: "pacs.008.001.08",
      parent: { kind: "id", id: "declarer" },
      elementOverrides: {
        [P.msgId]: { constraintOverrides: { Off: { disabled: false } } },
      },
    }
    const proj = projectMig(MESSAGE, [declarer, enabler])
    const off = proj.byPath
      .get(P.msgId)!
      .constraints.find((c) => c.name === "Off")!
    expect(off.disabled.effective).toBe(true)
    expect(off.disabled.source?.name).toBe("Declarer")
    expect(off.disabled.state).toBe("set")
    expect(off.disabled.stack.map((t) => [t.layer.name, t.value])).toEqual([
      ["Declarer", true],
      ["Enabler", false],
    ])
  })

  it("propagates exclusion to descendants as viaAncestor", () => {
    const proj = projection()
    const rmtInf = proj.byPath.get(P.rmtInf)!
    expect(rmtInf.excluded).toMatchObject({
      effective: true,
      viaAncestor: false,
    })
    expect(rmtInf.excluded.source?.name).toBe("Bank")

    const ustrd = proj.byPath.get(P.ustrd)!
    expect(ustrd.excluded).toMatchObject({
      effective: true,
      viaAncestor: true,
      source: null,
    })
  })

  it("lists orphan override paths and keeps them out of byPath", () => {
    const proj = projection()
    expect(proj.orphans.map((o) => o.path)).toEqual(["/Not/In/Schema"])
    expect(proj.orphans[0].override).toEqual({ definition: "orphan" })
    expect(proj.byPath.has("/Not/In/Schema")).toBe(false)
  })

  it("names the layers behind an orphan path's added rules", () => {
    const layer = (
      id: string,
      override: MessageImplementationGuide["elementOverrides"][string]
    ): MessageImplementationGuide => ({
      id,
      name: id,
      version: "1",
      messageIdentifier: "pacs.008.001.08",
      elementOverrides: { "/Gone": override },
    })
    const proj = projectMig(MESSAGE, [
      layer("A", { additionalConstraints: { R: { definition: "first" } } }),
      layer("B", { additionalConstraints: { R: { definition: "second" } } }),
      layer("C", { constraintOverrides: { R: { disabled: true } } }),
    ])
    const [orphan] = proj.orphans
    expect(orphan.override.additionalConstraints?.R.definition).toBe("second")
    // The declaration in force (B's), then the overlaying layer.
    expect(orphan.constraintLayers.R.map((l) => l.name)).toEqual(["B", "C"])
  })

  it("records which layers overlay a rule, an empty entry included", () => {
    const proj = projectMig(MESSAGE, [
      {
        id: "a",
        name: "A",
        version: "1",
        messageIdentifier: "pacs.008.001.08",
        elementOverrides: {
          [P.ustrd]: { constraintOverrides: { IsoRule: {} } },
        },
      },
    ])
    const [iso] = proj.byPath.get(P.ustrd)!.constraints
    expect(iso.overlaidBy.map((l) => l.name)).toEqual(["A"])
    expect(proj.byPath.get(P.msgId)!.constraints).toEqual([])
  })

  it("cuts a cyclic element instead of recursing forever", () => {
    // A is its own grandchild. The repository never produces this, but a
    // projection that recursed on it would hang the tab.
    const a = el("A")
    const b = el("B", {}, [a])
    a.elements = [b]
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    const proj = projectMig(messageOf(el("Doc", {}, [a])), [])
    expect([...proj.byPath.keys()]).toEqual(["/Doc", "/Doc/A", "/Doc/A/B"])
    expect(proj.byPath.get("/Doc/A/B")!.children).toEqual([])
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("cyclic element re-entry at /Doc/A/B/A")
    )
    warn.mockRestore()
  })

  it("gives DAG-shared elements a distinct node per path", () => {
    const shared = el("Amt", { baseType: "Amount", totalDigits: 18 })
    const root = el("Doc", {}, [el("A", {}, [shared]), el("B", {}, [shared])])
    const proj = projectMig(messageOf(root), [])
    const a = proj.byPath.get("/Doc/A/Amt")!
    const b = proj.byPath.get("/Doc/B/Amt")!
    expect(a).not.toBe(b)
    expect(a.element).toBe(b.element)
    expect(proj.byPath.size).toBe(5)
  })

  it("projects the plain ISO message with an empty chain", () => {
    const proj = projectMig(MESSAGE, [])
    expect(proj.leafDepth).toBe(0)
    expect(proj.layers).toEqual([])
    const ustrd = proj.byPath.get(P.ustrd)!
    expect(ustrd.fields.maxLength).toMatchObject({
      state: "iso",
      effective: 140,
    })
    expect(ustrd.constraints).toHaveLength(1)
    expect(ustrd.constraints[0].disabled.effective).toBe(false)
  })

  it("unions annotation-name declarations ancestor-first", () => {
    const proj = projection()
    expect(proj.elementAnnotationNames).toEqual(["Status"])
    expect(proj.constraintAnnotationNames).toEqual([])
  })
})

describe("projectMig — parity with the classic reads", () => {
  it("flattenOverridesBelow above the leaf ≡ mergeOverrides(chain)", () => {
    const proj = projection()
    expect(flattenOverridesBelow(proj, proj.leafDepth + 1)).toEqual(
      mergeOverrides(CHAIN)
    )
  })

  it("flattenOverridesBelow(leafDepth) ≡ mergeOverrides(chain without leaf)", () => {
    const proj = projection()
    expect(flattenOverridesBelow(proj, proj.leafDepth)).toEqual(
      mergeOverrides([EPC, CSM])
    )
  })

  it("every projected field effective ≡ fieldValue over the layer overrides", () => {
    const proj = projection()
    for (const node of proj.byPath.values()) {
      const layerOverrides = CHAIN.map((m) => m.elementOverrides[node.path])
      for (const key of FIELD_KEYS) {
        const p = node.fields[key]
        if (!p) continue
        expect(p.effective, `${node.path}.${key}`).toEqual(
          fieldValue(key, node.element, ...layerOverrides)
        )
      }
    }
  })

  it("every projected disabled ≡ the off switches of the merged override", () => {
    // The classic rule: an added rule's own `enabled: false`, or a
    // `constraintOverrides` disable on any rule, standard ones first.
    const proj = projection()
    const merged = mergeOverrides(CHAIN)
    for (const node of proj.byPath.values()) {
      const ov = merged[node.path]
      const overlaid = (name: string) =>
        ov?.constraintOverrides?.[name]?.disabled ?? false
      expect(
        node.constraints.map((c) => [c.name, c.disabled.effective]),
        node.path
      ).toEqual([
        ...node.element.constraints.map((c) => [c.name, overlaid(c.name)]),
        ...Object.entries(ov?.additionalConstraints ?? {}).map(([name, ac]) => [
          name,
          ac.enabled === false || overlaid(name),
        ]),
      ])
    }
  })

  it("ordinals match buildPathOrder one-for-one", () => {
    const proj = projection()
    const order = buildPathOrder(ROOT)
    expect(proj.byPath.size).toBe(order.size)
    for (const [path, node] of proj.byPath)
      expect(node.ordinal, path).toBe(order.get(path))
  })
})

describe("projectMig — one layer's constraints", () => {
  const E = "/Document"
  const constraintsOf = (
    isoConstraints: ReturnType<typeof constraint>[],
    override: MessageImplementationGuide["elementOverrides"][string]
  ) =>
    projectMig(messageOf(el("Document", { constraints: isoConstraints })), [
      {
        id: "m",
        name: "M",
        version: "1",
        messageIdentifier: "pacs.008.001.08",
        elementOverrides: { [E]: override },
      },
    ]).root.constraints

  it("lists standard then added constraints, tagged by origin", () => {
    const out = constraintsOf([constraint("Std")], {
      additionalConstraints: { Extra: { definition: "Extra def" } },
    })
    expect(out.map((c) => [c.name, c.origin])).toEqual([
      ["Std", "standard"],
      ["Extra", "additional"],
    ])
  })

  it("overlays an expression onto a standard constraint", () => {
    const [c] = constraintsOf([constraint("Std")], {
      constraintOverrides: { Std: { expression: "Amt > 0" } },
    })
    expect(c.expression.effective).toBe("Amt > 0")
  })

  it("overlays the definition (null removes it)", () => {
    const [set] = constraintsOf([constraint("Std")], {
      constraintOverrides: { Std: { definition: "Refined" } },
    })
    expect(set.definition.effective).toBe("Refined")
    const [blank] = constraintsOf([constraint("Std")], {
      constraintOverrides: { Std: { definition: null } },
    })
    expect(blank.definition.effective).toBeNull()
    expect(blank.definition.state).toBe("removed")
  })

  it("clears the standard expression when the overlay sets null", () => {
    const [c] = constraintsOf([constraint("Std", { expression: "old" })], {
      constraintOverrides: { Std: { expression: null } },
    })
    expect(c.expression.effective).toBeNull()
  })

  it("leaves a constraint untouched when no overlay targets its name", () => {
    const [c] = constraintsOf([constraint("Std", { expression: "keep" })], {
      constraintOverrides: { Other: { expression: "x" } },
    })
    expect(c.expression.effective).toBe("keep")
    expect(c.expression.state).toBe("iso")
  })

  it("reports the disabled flag from the overlay", () => {
    const out = constraintsOf([constraint("On"), constraint("Off")], {
      constraintOverrides: { Off: { disabled: true } },
    })
    expect(out.map((c) => [c.name, c.disabled.effective])).toEqual([
      ["On", false],
      ["Off", true],
    ])
  })

  it("disables an added constraint via its own `enabled: false` flag", () => {
    const [c] = constraintsOf([], {
      additionalConstraints: { Extra: { definition: "d", enabled: false } },
    })
    expect(c.disabled.effective).toBe(true)
  })

  it("treats an added constraint with no `enabled` flag as active", () => {
    const [c] = constraintsOf([], {
      additionalConstraints: { Extra: { definition: "d" } },
    })
    expect(c.disabled.effective).toBe(false)
  })

  it("still honours a legacy constraintOverrides disable on an added constraint", () => {
    const [c] = constraintsOf([], {
      additionalConstraints: { Extra: { definition: "d" } },
      constraintOverrides: { Extra: { disabled: true } },
    })
    expect(c.disabled.effective).toBe(true)
  })
})
