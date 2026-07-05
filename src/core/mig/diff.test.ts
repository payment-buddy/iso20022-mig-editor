import { describe, expect, it } from "vitest"
import type {
  Code,
  ElementOverrides,
  MessageDefinition,
  MessageElement,
  MessageImplementationGuide,
} from "@/core/types/types"
import { projectMig } from "./projectMig"
import {
  diffOverrides,
  diffProjection,
  diffProjections,
  isLoosening,
  renderSide,
  type FieldChange,
  type PathDiff,
} from "./diff"

function el(name: string, props: Partial<MessageElement> = {}): MessageElement {
  return {
    id: name,
    name,
    xmlTag: name,
    isAttribute: false,
    definition: "",
    minOccurs: 1,
    maxOccurs: 1,
    typeId: "",
    type: "",
    baseType: null,
    minInclusive: null,
    maxInclusive: null,
    totalDigits: null,
    fractionDigits: null,
    length: null,
    minLength: null,
    maxLength: null,
    pattern: null,
    baseValue: null,
    codes: [],
    constraints: [],
    examples: [],
    elements: [],
    ...props,
  }
}

const codes = (...names: string[]): Code[] =>
  names.map((codeName) => ({ codeName, definition: "" }))

const MESSAGE: MessageDefinition = {
  name: "CreditTransfer",
  identifier: "pacs.008.001.08",
  shortCode: "pacs.008",
  rootElement: el("Doc", {
    elements: [
      el("Amt", { baseType: "Amount" }),
      el("GrpHdr", {
        baseType: "Text",
        maxLength: 35,
        definition: "Group header",
        constraints: [
          { name: "StdRule", definition: "std" },
          { name: "OffRule", definition: "off" },
        ],
      }),
      el("Sts", { baseType: "CodeSet", codes: codes("ACTV", "INAC", "PEND") }),
    ],
  }),
}

const mig = (
  elementOverrides: ElementOverrides,
  props: Partial<MessageImplementationGuide> = {}
): MessageImplementationGuide => ({
  id: "epc",
  name: "EPC",
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides,
  ...props,
})

/** Diff one MIG's projection against the ISO message. */
const isoDiff = (elementOverrides: ElementOverrides): PathDiff[] =>
  diffProjection(projectMig(MESSAGE, [mig(elementOverrides)]))

const only = (elementOverrides: ElementOverrides): PathDiff =>
  isoDiff(elementOverrides)[0]

/** A change as the report reads it: label, direction-or-kind, and both sides. */
const row = (c: FieldChange) => ({
  label: c.label,
  kind: c.direction ?? c.kind,
  a: renderSide(c.ref, c.a),
  b: renderSide(c.ref, c.b),
})

describe("diffProjection — field classification against ISO", () => {
  it("classifies a narrowed bound as tightened, a widened one as loosened", () => {
    expect(only({ "/Doc/GrpHdr": { maxLength: 20 } }).fields.map(row)).toEqual([
      { label: "Max length", kind: "tightened", a: "35", b: "20" },
    ])
    expect(row(only({ "/Doc/GrpHdr": { maxLength: 50 } }).fields[0]).kind).toBe(
      "loosened"
    )
    expect(row(only({ "/Doc/GrpHdr": { minOccurs: 0 } }).fields[0]).kind).toBe(
      "loosened"
    )
  })

  it("treats a bound added where ISO had none as a tightening", () => {
    expect(row(only({ "/Doc/Amt": { minInclusive: 1 } }).fields[0])).toEqual({
      label: "Min inclusive",
      kind: "tightened",
      a: "none",
      b: "1",
    })
  })

  it("classifies a cleared (null) facet as removed", () => {
    expect(row(only({ "/Doc/GrpHdr": { maxLength: null } }).fields[0])).toEqual(
      {
        label: "Max length",
        kind: "removed",
        a: "35",
        b: "none",
      }
    )
  })

  it("skips a facet a MIG re-states at the ISO value", () => {
    expect(isoDiff({ "/Doc/GrpHdr": { maxLength: 35 } })).toEqual([])
  })

  it("marks maxOccurs 0 as excluded and reports no field changes", () => {
    const d = only({ "/Doc/Amt": { maxOccurs: 0 } })
    expect(d.excluded).toBe(true)
    expect(d.fields).toEqual([])
  })

  it("treats an allowed-values subset as tightened, a non-subset as loosened", () => {
    expect(
      row(only({ "/Doc/Sts": { allowedValues: ["ACTV"] } }).fields[0])
    ).toEqual({
      label: "Allowed values",
      kind: "tightened",
      a: "ACTV, INAC, PEND",
      b: "ACTV",
    })
    expect(
      row(only({ "/Doc/Sts": { allowedValues: ["ACTV", "NEW"] } }).fields[0])
        .kind
    ).toBe("loosened")
  })

  it("reads a cleared enumeration as 'any', not as 'none'", () => {
    expect(
      row(only({ "/Doc/Sts": { allowedValues: null } }).fields[0])
    ).toEqual({
      label: "Allowed values",
      kind: "removed",
      a: "ACTV, INAC, PEND",
      b: "any",
    })
  })

  it("classifies a pattern added where ISO had none", () => {
    expect(
      row(only({ "/Doc/GrpHdr": { pattern: "[A-Z]+" } }).fields[0])
    ).toEqual({ label: "Pattern", kind: "added", a: "none", b: "[A-Z]+" })
  })

  it("treats definition as an informational change and annotations as added", () => {
    const d = only({
      "/Doc/GrpHdr": {
        definition: "Bank rule",
        annotations: { Usage: "debit" },
      },
    })
    expect(d.fields.map(row)).toEqual([
      {
        label: "Definition",
        kind: "changed",
        a: "Group header",
        b: "Bank rule",
      },
      { label: "Usage", kind: "added", a: "none", b: "debit" },
    ])
  })

  it("names the layer that caused each change", () => {
    const parent = mig(
      { "/Doc/GrpHdr": { maxLength: 30 } },
      { id: "base", name: "Base", version: "1" }
    )
    const leaf = mig(
      { "/Doc/GrpHdr": { minOccurs: 0 } },
      { parent: { kind: "id", id: "base" } }
    )
    const fields = diffProjection(projectMig(MESSAGE, [parent, leaf]))[0].fields
    expect(fields.map((c) => [c.label, c.layer?.key, c.layer?.depth])).toEqual([
      ["Min occurs", "EPC:1.0", 2],
      ["Max length", "Base:1", 1],
    ])
  })
})

describe("diffProjection — constraints", () => {
  it("carries an added constraint with its expression, annotations and layer", () => {
    const d = only({
      "/Doc/GrpHdr": {
        additionalConstraints: {
          R: {
            definition: "must hold",
            expression: "x > 0",
            annotations: { Severity: "high" },
          },
        },
      },
    })
    expect(d.constraints).toEqual([
      {
        name: "R",
        origin: "additional",
        definition: "must hold",
        expression: "x > 0",
        annotations: [{ name: "Severity", value: "high" }],
        disabled: false,
        layer: { key: "EPC:1.0", name: "EPC", version: "1.0", depth: 1 },
      },
    ])
  })

  it("reports an overlaid standard rule and a disabled one, leaving untouched rules out", () => {
    const d = only({
      "/Doc/GrpHdr": {
        constraintOverrides: {
          StdRule: { expression: "x > 0" },
          OffRule: { disabled: true },
        },
      },
    })
    expect(d.constraints).toEqual([
      expect.objectContaining({
        name: "StdRule",
        origin: "standard",
        expression: "x > 0",
        disabled: false,
      }),
      expect.objectContaining({
        name: "OffRule",
        origin: "standard",
        disabled: true,
      }),
    ])
  })

  it("names the layer that overlaid a rule, not the ancestor that declared it", () => {
    const parent = mig(
      {
        "/Doc/GrpHdr": {
          additionalConstraints: { R: { definition: "from base" } },
        },
      },
      { id: "base", name: "Base", version: "1" }
    )
    const leaf = mig(
      { "/Doc/GrpHdr": { constraintOverrides: { R: { disabled: true } } } },
      { parent: { kind: "id", id: "base" } }
    )
    const [report] = diffProjection(projectMig(MESSAGE, [parent, leaf]))[0]
      .constraints
    expect(report).toMatchObject({
      name: "R",
      definition: "from base",
      disabled: true,
      layer: { key: "EPC:1.0", depth: 2 },
    })
  })

  it("leaves an element alone when the chain touched none of its rules", () => {
    expect(isoDiff({})).toEqual([])
  })
})

describe("diffProjection — structure", () => {
  it("emits elements in message document order", () => {
    const paths = isoDiff({
      "/Doc/Sts": { allowedValues: ["ACTV", "NEW"] },
      "/Doc/GrpHdr": { maxLength: 20 },
    }).map((d) => d.name)
    expect(paths).toEqual(["GrpHdr", "Sts"]) // GrpHdr precedes Sts in the message
  })

  it("reports an override path that isn't in the message as an orphan", () => {
    const [d] = isoDiff({ "/Doc/Ghost": { minOccurs: 0 } })
    expect(d).toMatchObject({ path: "/Doc/Ghost", name: "Ghost", orphan: true })
    // No ISO element to compare against, so nothing is tightened or loosened.
    expect(d.fields.map(row)).toEqual([
      { label: "Min occurs", kind: "added", a: null, b: "0" },
    ])
  })

  it("keeps an orphan path's own rules structured", () => {
    const [d] = isoDiff({
      "/Doc/Ghost": {
        additionalConstraints: {
          R: {
            definition: "must hold",
            expression: "x > 0",
            enabled: false,
            annotations: { Severity: "high" },
          },
        },
      },
    })
    expect(d.constraints).toEqual([
      {
        name: "R",
        origin: "additional",
        definition: "must hold",
        expression: "x > 0",
        annotations: [{ name: "Severity", value: "high" }],
        disabled: true,
        layer: { key: "EPC:1.0", name: "EPC", version: "1.0", depth: 1 },
      },
    ])
    // …and doesn't also report them as an opaque field row.
    expect(d.fields).toEqual([])
  })

  it("applies an overlay to an orphan path's own rule", () => {
    const [d] = isoDiff({
      "/Doc/Ghost": {
        additionalConstraints: {
          R: { definition: "original", annotations: { Severity: "low" } },
        },
        constraintOverrides: {
          R: {
            definition: "retargeted",
            disabled: true,
            annotations: { Severity: "high" },
          },
        },
      },
    })
    expect(d.constraints).toEqual([
      expect.objectContaining({
        name: "R",
        definition: "retargeted",
        disabled: true,
        annotations: [{ name: "Severity", value: "high" }],
      }),
    ])
    // The overlay is folded into the rule, not reported twice.
    expect(d.fields).toEqual([])
  })

  it("merges the chain before diffing, the leaf winning", () => {
    const parent = mig(
      { "/Doc/GrpHdr": { maxLength: 30 } },
      { id: "base", name: "Base", version: "1" }
    )
    const leaf = mig(
      { "/Doc/GrpHdr": { maxLength: 20 } },
      { parent: { kind: "id", id: "base" } }
    )
    const fields = diffProjection(projectMig(MESSAGE, [parent, leaf]))[0].fields
    expect(row(fields[0])).toEqual({
      label: "Max length",
      kind: "tightened",
      a: "35",
      b: "20",
    })
  })
})

describe("isLoosening", () => {
  it("counts a loosened bound and a cleared restriction", () => {
    expect(
      only({ "/Doc/GrpHdr": { maxLength: 50 } }).fields.map(isLoosening)
    ).toEqual([true])
    expect(
      only({ "/Doc/GrpHdr": { maxLength: null } }).fields.map(isLoosening)
    ).toEqual([true])
    expect(
      only({ "/Doc/Sts": { allowedValues: null } }).fields.map(isLoosening)
    ).toEqual([true])
  })

  it("does not count a tightening, or a dropped description", () => {
    expect(
      only({ "/Doc/GrpHdr": { maxLength: 20 } }).fields.map(isLoosening)
    ).toEqual([false])
    expect(
      only({ "/Doc/GrpHdr": { definition: null } }).fields.map(isLoosening)
    ).toEqual([false])
  })
})

describe("diffOverrides — declared documents", () => {
  it("reports no differing paths for identical overrides", () => {
    const o = { "/Doc/Amt": { maxLength: 18, pattern: "[0-9]+" } }
    expect(diffOverrides(o, o)).toEqual([])
  })

  it("uses the resolved element name when a resolver is given, else the last step", () => {
    const a = { "/Doc/GrpHdr": { maxLength: 5 } }
    const b = { "/Doc/GrpHdr": { maxLength: 9 } }
    expect(diffOverrides(a, b)[0].name).toBe("GrpHdr")
    expect(
      diffOverrides(a, b, {
        nameFor: (p) => (p === "/Doc/GrpHdr" ? "Group Header" : undefined),
      })[0].name
    ).toBe("Group Header")
  })

  it("classifies a changed scalar with both rendered values", () => {
    const paths = diffOverrides(
      { "/Doc/Amt": { maxLength: 18 } },
      { "/Doc/Amt": { maxLength: 12 } }
    )
    expect(paths).toHaveLength(1)
    expect(paths[0]).toMatchObject({
      path: "/Doc/Amt",
      name: "Amt",
      kind: "changed",
    })
    expect(paths[0].fields).toHaveLength(1)
    expect(paths[0].fields[0]).toMatchObject({
      label: "Max length",
      kind: "changed",
      ref: { type: "field", field: "maxLength" },
    })
    expect(row(paths[0].fields[0])).toEqual({
      label: "Max length",
      kind: "tightened", // direction is still computed; the screens tint by `kind`
      a: "18",
      b: "12",
    })
  })

  it("classifies a field present in only one document as added/removed", () => {
    const a = { "/Doc/Amt": { maxLength: 18 } }
    const b = { "/Doc/Amt": { maxLength: 18, minLength: 1 } }
    expect(diffOverrides(a, b)[0].fields.map(row)).toEqual([
      { label: "Min length", kind: "added", a: null, b: "1" },
    ])
    expect(diffOverrides(b, a)[0].fields.map(row)).toEqual([
      { label: "Min length", kind: "removed", a: "1", b: null },
    ])
  })

  it("distinguishes absent (inherits) from null (cleared)", () => {
    expect(
      diffOverrides(
        { "/Doc/Amt": {} },
        { "/Doc/Amt": { pattern: null } }
      )[0].fields.map(row)
    ).toEqual([{ label: "Pattern", kind: "added", a: null, b: "cleared" }])
  })

  it("does not flag a field both documents clear to null", () => {
    const o = { "/Doc/Amt": { pattern: null } }
    expect(diffOverrides(o, o)).toEqual([])
  })

  it("treats allowedValues as a set (order-insensitive)", () => {
    const a = { "/Doc/Ccy": { allowedValues: ["EUR", "USD"] } }
    expect(
      diffOverrides(a, { "/Doc/Ccy": { allowedValues: ["USD", "EUR"] } })
    ).toEqual([])
    const c = { "/Doc/Ccy": { allowedValues: ["USD", "EUR", "GBP"] } }
    expect(diffOverrides(a, c)[0].fields[0]).toMatchObject({
      label: "Allowed values",
      kind: "changed",
    })
  })

  it("diffs annotations per name", () => {
    const fields = diffOverrides(
      { "/Doc/Amt": { annotations: { Usage: "Required", Note: "x" } } },
      { "/Doc/Amt": { annotations: { Usage: "Optional" } } }
    )[0].fields
    expect(fields.map(row)).toEqual([
      { label: "Usage", kind: "changed", a: "Required", b: "Optional" },
      { label: "Note", kind: "removed", a: "x", b: null },
    ])
    expect(fields[0].ref).toEqual({ type: "annotation", name: "Usage" })
  })

  it("diffs additional constraints per name and ignores identical ones", () => {
    const fields = diffOverrides(
      {
        "/Doc/Amt": {
          additionalConstraints: {
            R1: { definition: "must be positive" },
            R2: { definition: "kept", expression: "a > 0" },
          },
        },
      },
      {
        "/Doc/Amt": {
          additionalConstraints: {
            R1: { definition: "must be non-negative" },
            R2: { definition: "kept", expression: "a > 0" },
          },
        },
      }
    )[0].fields
    expect(fields).toHaveLength(1)
    expect(fields[0]).toMatchObject({
      label: "Constraint “R1”",
      kind: "changed",
      ref: { type: "constraint", name: "R1" },
    })
  })

  it("flags a constraint that differs only by annotation, or only by being switched off", () => {
    const base = {
      "/Doc/Amt": {
        additionalConstraints: {
          R1: { definition: "d", annotations: { S: "1" } },
        },
      },
    }
    expect(
      diffOverrides(base, {
        "/Doc/Amt": {
          additionalConstraints: {
            R1: { definition: "d", annotations: { S: "2" } },
          },
        },
      })[0].fields[0]
    ).toMatchObject({ label: "Constraint “R1”", kind: "changed" })

    const off = diffOverrides(
      { "/Doc/Amt": { additionalConstraints: { R1: { definition: "d" } } } },
      {
        "/Doc/Amt": {
          additionalConstraints: { R1: { definition: "d", enabled: false } },
        },
      }
    )[0].fields
    expect(off.map(row)).toEqual([
      { label: "Constraint “R1”", kind: "changed", a: "d", b: "d (disabled)" },
    ])
  })

  it("keeps a cleared constraint annotation apart from an absent one", () => {
    const absent = {
      "/Doc/Amt": { additionalConstraints: { R1: { definition: "d" } } },
    }
    const cleared = {
      "/Doc/Amt": {
        additionalConstraints: {
          R1: { definition: "d", annotations: { S: null } },
        },
      },
    }
    // Absent inherits the ancestor's annotation; `null` clears it. Different edits.
    expect(diffOverrides(absent, cleared)[0].fields[0]).toMatchObject({
      label: "Constraint “R1”",
      kind: "changed",
    })
    expect(
      diffOverrides(
        { "/Doc/Amt": { constraintOverrides: { StdRule: {} } } },
        {
          "/Doc/Amt": {
            constraintOverrides: { StdRule: { annotations: { S: null } } },
          },
        }
      )[0].fields[0]
    ).toMatchObject({ label: "Rule “StdRule”", kind: "changed" })
  })

  it("diffs constraint overlays — the v1 blind spot", () => {
    const fields = diffOverrides(
      {},
      { "/Doc/Amt": { constraintOverrides: { StdRule: { disabled: true } } } }
    )[0].fields
    expect(fields.map(row)).toEqual([
      { label: "Rule “StdRule”", kind: "added", a: null, b: "disabled" },
    ])
    expect(fields[0].ref).toEqual({
      type: "constraintOverride",
      name: "StdRule",
    })
  })

  it("ignores an overlay both documents state the same way", () => {
    const o = {
      "/Doc/Amt": {
        constraintOverrides: {
          StdRule: { expression: "a > 0", disabled: false },
        },
      },
    }
    expect(diffOverrides(o, structuredClone(o))).toEqual([])
  })

  it("reports a path present in only one document", () => {
    const paths = diffOverrides(
      { "/Doc/Amt": { maxLength: 18 } },
      {
        "/Doc/Amt": { maxLength: 18 },
        "/Doc/Ccy": { allowedValues: ["EUR"] },
      }
    )
    expect(paths).toHaveLength(1)
    expect(paths[0]).toMatchObject({ path: "/Doc/Ccy", kind: "added" })
    // No direction: a document that doesn't mention the field is not a baseline.
    expect(paths[0].fields.map(row)).toEqual([
      { label: "Allowed values", kind: "added", a: null, b: "EUR" },
    ])
  })

  it("orders paths by the supplied schema-order map, unknowns last alphabetically", () => {
    const a = {
      "/Doc/Z": { maxLength: 1 },
      "/Doc/A": { maxLength: 1 },
      "/Doc/Orphan": { maxLength: 1 },
    }
    const b = {
      "/Doc/Z": { maxLength: 2 },
      "/Doc/A": { maxLength: 2 },
      "/Doc/Orphan": { maxLength: 2 },
    }
    const order = new Map([
      ["/Doc/Z", 0],
      ["/Doc/A", 1],
    ])
    expect(diffOverrides(a, b, { order }).map((p) => p.path)).toEqual([
      "/Doc/Z",
      "/Doc/A",
      "/Doc/Orphan",
    ])
  })

  it("renders definition edge cases (empty vs cleared)", () => {
    expect(
      diffOverrides(
        { "/Doc/Amt": { definition: "" } },
        { "/Doc/Amt": { definition: null } }
      )[0].fields.map(row)
    ).toEqual([
      { label: "Definition", kind: "changed", a: "(empty)", b: "cleared" },
    ])
  })

  it("truncates a long list, keeping the total in view", () => {
    const many = Array.from({ length: 10 }, (_, i) => `C${i}`)
    const [change] = diffOverrides(
      {},
      { "/Doc/Ccy": { allowedValues: many } }
    )[0].fields
    expect(renderSide(change.ref, change.b)).toBe(
      "C0, C1, C2, C3, C4, C5, C6, C7, … (10)"
    )
  })
})

// A second version of the same message: GrpHdr's max length was relaxed
// 35 → 140, Sts gained a code, Amt lost its inclusive floor, /Doc/Sts's
// sibling /Doc/Legacy is gone and /Doc/Uetr is new.
const MESSAGE_V2: MessageDefinition = {
  name: "CreditTransfer",
  identifier: "pacs.008.001.10",
  shortCode: "pacs.008",
  rootElement: el("Doc", {
    elements: [
      el("Amt", { baseType: "Amount" }),
      el("GrpHdr", {
        baseType: "Text",
        maxLength: 140,
        definition: "Group header",
        constraints: [{ name: "StdRule", definition: "std" }],
      }),
      el("Sts", {
        baseType: "CodeSet",
        codes: codes("ACTV", "INAC", "PEND", "RJCT"),
      }),
      el("Uetr", { baseType: "Text", maxLength: 36 }),
    ],
  }),
}

const MESSAGE_V1_EXTRA: MessageDefinition = {
  ...MESSAGE,
  rootElement: el("Doc", {
    elements: [
      ...MESSAGE.rootElement.elements,
      el("Legacy", { baseType: "Text" }),
    ],
  }),
}

describe("diffProjections — one chain over two message versions", () => {
  const project = (
    message: MessageDefinition,
    overrides: ElementOverrides = {}
  ) => projectMig(message, [mig(overrides)])

  it("reports how the ISO baseline moved under an unchanged chain", () => {
    const changed = diffProjections(
      project(MESSAGE, { "/Doc/GrpHdr": { maxLength: 20 } }),
      project(MESSAGE_V2, { "/Doc/GrpHdr": { maxLength: 20 } }),
      { on: "iso" }
    )
    const grpHdr = changed.find((p) => p.path === "/Doc/GrpHdr")!
    expect(grpHdr.fields.map(row)).toEqual([
      { label: "Max length", kind: "loosened", a: "35", b: "140" },
    ])
  })

  it("finds nothing on the effective reading when the override pins the field", () => {
    // The MIG sets maxLength on both sides, so the value in force never moved —
    // only the baseline underneath it did.
    const effective = diffProjections(
      project(MESSAGE, { "/Doc/GrpHdr": { maxLength: 20 } }),
      project(MESSAGE_V2, { "/Doc/GrpHdr": { maxLength: 20 } })
    )
    expect(effective.find((p) => p.path === "/Doc/GrpHdr")).toBeUndefined()
  })

  it("attributes an effective change to the layer that produced it", () => {
    const [d] = diffProjections(
      project(MESSAGE),
      project(MESSAGE, { "/Doc/GrpHdr": { maxLength: 20 } })
    )
    expect(d.path).toBe("/Doc/GrpHdr")
    expect(d.fields[0].layer?.name).toBe("EPC")
  })

  it("reports added and removed paths with no field rows", () => {
    const d = diffProjections(project(MESSAGE_V1_EXTRA), project(MESSAGE_V2), {
      on: "iso",
    })
    expect(d.find((p) => p.path === "/Doc/Uetr")).toMatchObject({
      kind: "added",
      fields: [],
    })
    expect(d.find((p) => p.path === "/Doc/Legacy")).toMatchObject({
      kind: "removed",
      fields: [],
    })
    // Removed paths come last, after b's document order.
    expect(d[d.length - 1].path).toBe("/Doc/Legacy")
  })

  it("reads a facet that stopped applying as a removal", () => {
    const retyped: MessageDefinition = {
      ...MESSAGE,
      rootElement: el("Doc", {
        elements: [
          el("Amt", { baseType: "Amount" }),
          el("GrpHdr", { baseType: null }),
        ],
      }),
    }
    const d = diffProjections(project(MESSAGE), project(retyped), { on: "iso" })
    const grpHdr = d.find((p) => p.path === "/Doc/GrpHdr")!
    expect(grpHdr.fields.map((c) => [c.label, c.kind])).toContainEqual([
      "Max length",
      "removed",
    ])
  })

  it("finds nothing when both sides project the same message", () => {
    expect(diffProjections(project(MESSAGE), project(MESSAGE))).toEqual([])
    expect(
      diffProjections(project(MESSAGE), project(MESSAGE), { on: "iso" })
    ).toEqual([])
  })
})
