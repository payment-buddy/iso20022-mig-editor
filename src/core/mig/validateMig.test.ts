import { describe, expect, it } from "vitest"
import type {
  Code,
  ElementOverrides,
  MessageDefinition,
  MessageElement,
  MessageImplementationGuide,
} from "@/core/types/types"
import { projectMig } from "./projectMig"
import { validateMigConsistency } from "./validateMig"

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
      el("GrpHdr", {
        baseType: "Text",
        maxLength: 35,
        constraints: [{ name: "R1", definition: "std" }],
      }), // mandatory (minOccurs 1)
      el("Amt", { baseType: "Amount", fractionDigits: 2 }),
      el("Sts", { baseType: "CodeSet", codes: codes("ACTV", "INAC") }),
      el("Purp", {
        baseType: "CodeSet",
        type: "ExternalPurpose1Code",
        codes: codes("CASH", "SALA"),
      }),
      el("Opt", { minOccurs: 0 }), // optional
    ],
  }),
}

/** Validate `overrides` as the leaf of a (possibly one-deep) projected chain. */
function run(overrides: ElementOverrides, inherited: ElementOverrides = {}) {
  const parent: MessageImplementationGuide | null =
    Object.keys(inherited).length > 0
      ? {
          id: "parent",
          name: "Parent",
          version: "1.0",
          messageIdentifier: "pacs.008.001.08",
          elementOverrides: inherited,
        }
      : null
  const mig: MessageImplementationGuide = {
    id: "epc",
    name: "EPC",
    version: "1.0",
    messageIdentifier: "pacs.008.001.08",
    ...(parent ? { parent: { kind: "id" as const, id: "parent" } } : {}),
    elementOverrides: overrides,
  }
  return validateMigConsistency(
    projectMig(MESSAGE, parent ? [parent, mig] : [mig])
  )
}

describe("validateMigConsistency", () => {
  it("returns nothing for a clean (tightening) MIG", () => {
    expect(run({ "/Doc/GrpHdr": { maxLength: 20 } })).toEqual([]) // tighter than 35
  })

  it("flags a loosened facet against the ISO baseline", () => {
    const d = run({ "/Doc/GrpHdr": { maxLength: 50 } })
    expect(d).toEqual([
      {
        path: "/Doc/GrpHdr",
        elementName: "GrpHdr",
        field: "Max length",
        message: expect.stringMatching(/above 35/i),
        kind: "loosening",
        orphan: false,
      },
    ])
  })

  it("tags consistency issues distinctly from loosening", () => {
    // Empty range and invalid pattern are consistency issues…
    expect(
      run({ "/Doc/GrpHdr": { minLength: 10, maxLength: 5 } })[0].kind
    ).toBe("consistency")
    expect(run({ "/Doc/GrpHdr": { pattern: "[" } })[0].kind).toBe("consistency")
    // …while a relaxed facet or a disabled rule is loosening.
    expect(run({ "/Doc/GrpHdr": { maxLength: 50 } })[0].kind).toBe("loosening")
    expect(
      run({
        "/Doc/GrpHdr": { constraintOverrides: { R1: { disabled: true } } },
      })[0].kind
    ).toBe("loosening")
  })

  it("flags a lowered min facet", () => {
    expect(run({ "/Doc/GrpHdr": { minOccurs: 0 } })[0]).toMatchObject({
      field: "Min occurs",
      message: expect.stringMatching(/below 1/i),
    })
  })

  it("flags empty ranges, including an exclusion that still requires the element", () => {
    expect(
      run({ "/Doc/GrpHdr": { minLength: 10, maxLength: 5 } })[0]
    ).toMatchObject({
      field: "Max length",
      message: expect.stringMatching(/length: max 5 is below min 10/i),
    })
    // A positive max below min occurs.
    expect(
      run({ "/Doc/GrpHdr": { minOccurs: 2, maxOccurs: 1 } })[0]
    ).toMatchObject({
      field: "Max occurs",
      message: expect.stringMatching(/occurs: max 1 is below min 2/i),
    })
    // Excluding (max 0) a mandatory element (min 1) leaves min > max → flagged.
    expect(run({ "/Doc/GrpHdr": { maxOccurs: 0 } })[0]).toMatchObject({
      field: "Max occurs",
      message: expect.stringMatching(/occurs: max 0 is below min 1/i),
    })
    // A clean exclusion of an optional element (min already 0) is fine.
    expect(run({ "/Doc/Opt": { maxOccurs: 0 } })).toEqual([])
  })

  it("flags an invalid pattern", () => {
    expect(run({ "/Doc/GrpHdr": { pattern: "[" } })[0]).toMatchObject({
      field: "Pattern",
      message: expect.stringMatching(/invalid pattern/i),
    })
  })

  it("never flags an allowed-values list against the ISO code set", () => {
    // An override's listed codes are never checked for membership in the
    // standard set — values beyond the ISO snapshot are legitimate.
    expect(run({ "/Doc/Sts": { allowedValues: ["ACTV", "NEW"] } })).toEqual([])
    expect(run({ "/Doc/Sts": { allowedValues: ["ACTV"] } })).toEqual([])
    // …including open-ended external code sets.
    expect(run({ "/Doc/Purp": { allowedValues: ["CASH", "SUPP"] } })).toEqual(
      []
    )
  })

  it("never flags an allowed-values list against an inherited list", () => {
    // Adding a value beyond an inherited overlay is not an inconsistency,
    // regardless of whether the element is an external code set.
    const inherited: ElementOverrides = {
      "/Doc/Sts": { allowedValues: ["ACTV"] },
      "/Doc/Purp": { allowedValues: ["CASH"] },
    }
    expect(
      run({ "/Doc/Sts": { allowedValues: ["ACTV", "NEW"] } }, inherited)
    ).toEqual([])
    expect(
      run({ "/Doc/Purp": { allowedValues: ["CASH", "SUPP"] } }, inherited)
    ).toEqual([])
  })

  it("flags examples outside the allowed values in force", () => {
    // Against the ISO code set…
    expect(run({ "/Doc/Sts": { examples: ["ACTV", "NEW"] } })[0]).toMatchObject(
      {
        path: "/Doc/Sts",
        field: "Examples",
        message: expect.stringMatching(/"NEW" is not an allowed value\./i),
        kind: "consistency",
      }
    )
    // …and against the list this MIG restricted to.
    expect(
      run({ "/Doc/Sts": { allowedValues: ["ACTV"], examples: ["INAC"] } })[0]
    ).toMatchObject({
      field: "Examples",
      message: expect.stringMatching(/"INAC" is not an allowed value\./i),
    })
    // Restricting the list is enough to strand an inherited example.
    expect(
      run(
        { "/Doc/Sts": { allowedValues: ["ACTV"] } },
        { "/Doc/Sts": { examples: ["INAC"] } }
      )[0]
    ).toMatchObject({ field: "Examples" })
    expect(run({ "/Doc/Sts": { examples: ["ACTV", "INAC"] } })).toEqual([])
  })

  it("flags examples against every other constraint too", () => {
    // Facets…
    expect(
      run({ "/Doc/GrpHdr": { examples: ["x".repeat(40)] } })[0]
    ).toMatchObject({
      field: "Examples",
      message: expect.stringMatching(/longer than max length 35/i),
    })
    expect(
      run({ "/Doc/GrpHdr": { pattern: "[A-Z]+", examples: ["abc"] } })[0]
    ).toMatchObject({
      field: "Examples",
      message: expect.stringMatching(/does not match pattern/i),
    })
    // …digits and the inclusive range.
    expect(run({ "/Doc/Amt": { examples: ["1.234"] } })[0]).toMatchObject({
      field: "Examples",
      message: expect.stringMatching(/more than 2 fraction digits/i),
    })
    expect(
      run({ "/Doc/Amt": { maxInclusive: 1000, examples: ["5000"] } })[0]
    ).toMatchObject({
      field: "Examples",
      message: expect.stringMatching(/above the maximum 1000/i),
    })
  })

  it("flags each offending example once, and only the offending ones", () => {
    const d = run({ "/Doc/GrpHdr": { maxLength: 3, examples: ["ok", "abcd"] } })
    // The tightened facet is itself clean (35 → 3 tightens), so the only
    // findings are about the examples — one, for the offender.
    expect(d).toHaveLength(1)
    expect(d[0].message).toMatch(/"abcd" is longer than max length 3/i)
  })

  it("waives the example check for an untouched external code set", () => {
    // The ISO snapshot is open-ended, so an example beyond it isn't wrong…
    expect(run({ "/Doc/Purp": { examples: ["SUPP"] } })).toEqual([])
    // …until the MIG restricts the list itself.
    expect(
      run({ "/Doc/Purp": { allowedValues: ["CASH"], examples: ["SUPP"] } })[0]
    ).toMatchObject({ field: "Examples", kind: "consistency" })
    // Removing the list drops the restriction entirely, so there is nothing
    // left for an example to be outside of — the removal itself is the finding.
    expect(
      run({ "/Doc/Sts": { allowedValues: null, examples: ["NEW"] } }).map(
        (d) => d.kind
      )
    ).toEqual(["loosening"])
  })

  it("blames the leaf only for what its own tightening broke", () => {
    // The parent already contradicts itself: `abc` can't match `[A-Z]+`.
    const inherited: ElementOverrides = {
      "/Doc/GrpHdr": { pattern: "[A-Z]+", examples: ["abc"] },
    }
    // Tightening an unrelated facet doesn't make that the child's finding…
    expect(run({ "/Doc/GrpHdr": { maxLength: 10 } }, inherited)).toEqual([])
    // …but a facet the inherited example now fails is, and it isn't masked by
    // the inherited pattern violation that was already there.
    expect(
      run({ "/Doc/GrpHdr": { maxLength: 2 } }, inherited)[0]
    ).toMatchObject({
      field: "Examples",
      message: expect.stringMatching(/"abc" is longer than max length 2/i),
    })
  })

  it("leaves an inherited example/constraint pair to its own MIG", () => {
    // This MIG declares neither the examples nor a facet they answer to, so the
    // mismatch is not its finding.
    expect(
      run(
        { "/Doc/Sts": { definition: "x" } },
        { "/Doc/Sts": { allowedValues: ["ACTV"], examples: ["INAC"] } }
      )
    ).toEqual([])
  })

  it("loosens against the inherited baseline, not just ISO", () => {
    const inherited: ElementOverrides = { "/Doc/GrpHdr": { maxLength: 20 } }
    // 30 is tighter than ISO 35 but looser than the inherited 20 → flagged.
    expect(
      run({ "/Doc/GrpHdr": { maxLength: 30 } }, inherited)[0]
    ).toMatchObject({
      field: "Max length",
      message: expect.stringMatching(/above 20/i),
    })
  })

  it("flags a restriction removed outright as a loosening", () => {
    // `null` is "no limit" — the loosest value a facet can take.
    expect(run({ "/Doc/GrpHdr": { maxLength: null } })).toEqual([
      {
        path: "/Doc/GrpHdr",
        elementName: "GrpHdr",
        field: "Max length",
        message: expect.stringMatching(/max length limit of 35 is removed/i),
        kind: "loosening",
        orphan: false,
      },
    ])
    expect(run({ "/Doc/GrpHdr": { maxOccurs: null } })[0]).toMatchObject({
      field: "Max occurs",
      message: expect.stringMatching(/max occurs limit of 1 is removed/i),
      kind: "loosening",
    })
    expect(run({ "/Doc/Sts": { allowedValues: null } })[0]).toMatchObject({
      field: "Allowed values",
      kind: "loosening",
    })
    // Against an inherited restriction too: ISO sets no pattern here.
    expect(
      run(
        { "/Doc/GrpHdr": { pattern: null } },
        { "/Doc/GrpHdr": { pattern: "[A-Z]+" } }
      )[0]
    ).toMatchObject({
      field: "Pattern",
      message: expect.stringMatching(/pattern restriction is removed/i),
      kind: "loosening",
    })
  })

  it("is silent about removing a restriction that was never there", () => {
    expect(run({ "/Doc/Amt": { maxInclusive: null } })).toEqual([])
    expect(run({ "/Doc/GrpHdr": { pattern: null } })).toEqual([])
  })

  it("is silent when a limit goes back where the parent removed it", () => {
    // Judged on the resulting value: any limit is tighter than none, however
    // it compares with the ISO limit the parent dropped.
    const inherited: ElementOverrides = { "/Doc/GrpHdr": { maxLength: null } }
    expect(run({ "/Doc/GrpHdr": { maxLength: 50 } }, inherited)).toEqual([])
    // Repeating the parent's removal adds nothing of this MIG's own.
    expect(run({ "/Doc/GrpHdr": { maxLength: null } }, inherited)).toEqual([])
  })

  it("aggregates diagnostics across paths", () => {
    const d = run({
      "/Doc/GrpHdr": { maxLength: 50 },
      "/Doc/Amt": { fractionDigits: 5 },
    })
    expect(d).toHaveLength(2)
    expect(d.map((x) => x.elementName).sort()).toEqual(["Amt", "GrpHdr"])
  })

  it("flags disabling a rule as looser than the original", () => {
    const d = run({
      "/Doc/GrpHdr": { constraintOverrides: { R1: { disabled: true } } },
    })
    expect(d).toContainEqual(
      expect.objectContaining({
        path: "/Doc/GrpHdr",
        field: "Constraint",
        message: expect.stringMatching(/disables the "R1" rule.*looser/i),
      })
    )
  })

  it("flags an override path this message version doesn't have", () => {
    const d = run({ "/Doc/Gone": { maxLength: 20 } })
    expect(d).toEqual([
      {
        path: "/Doc/Gone",
        elementName: "Gone",
        field: "Path",
        message: expect.stringMatching(/not in pacs\.008\.001\.08/i),
        kind: "orphan",
        orphan: true,
      },
    ])
  })

  it("says nothing else about an orphan path", () => {
    // A loosened facet on a path that isn't there is not a second problem.
    expect(run({ "/Doc/Gone": { maxLength: 500, pattern: "[" } })).toHaveLength(
      1
    )
  })

  it("flags an overlay on a rule the element doesn't carry", () => {
    const d = run({
      "/Doc/GrpHdr": { constraintOverrides: { Nope: { disabled: true } } },
    })
    // The rule is absent, so this is an inert overlay — not a loosening.
    expect(d).toEqual([
      {
        path: "/Doc/GrpHdr",
        elementName: "GrpHdr",
        field: "Constraint",
        message: expect.stringMatching(/overlays the "Nope" rule/i),
        kind: "orphan",
        orphan: false,
        // Names the overlay to delete when the user removes it.
        constraint: "Nope",
      },
    ])
  })

  it("flags an added rule that takes the name of a standard one", () => {
    // GrpHdr carries the ISO rule R1. Rules are told apart by name alone, so
    // a second R1 could be neither opened nor overlaid on its own.
    const d = run({
      "/Doc/GrpHdr": {
        additionalConstraints: {
          R1: { definition: "mine" },
          Extra: { definition: "fine" },
        },
      },
    })
    expect(d).toEqual([
      {
        path: "/Doc/GrpHdr",
        elementName: "GrpHdr",
        field: "Constraint",
        message: expect.stringMatching(/adds a "R1" rule.*already has/i),
        kind: "clash",
        orphan: false,
        // Names the added rule to rename.
        constraint: "R1",
      },
    ])
  })

  it("leaves a parent's clashing rule to the parent", () => {
    expect(
      run(
        { "/Doc/GrpHdr": { maxLength: 20 } },
        { "/Doc/GrpHdr": { additionalConstraints: { R1: { definition: "" } } } }
      )
    ).toEqual([])
  })

  it("does not flag an overlay on a rule the chain itself added", () => {
    // `additionalConstraints` land in the projection, so overlaying one is fine.
    expect(
      run(
        {
          "/Doc/GrpHdr": {
            constraintOverrides: { Extra: { definition: "x" } },
          },
        },
        {
          "/Doc/GrpHdr": {
            additionalConstraints: { Extra: { definition: "added" } },
          },
        }
      )
    ).toEqual([])
  })

  it("does not re-flag a rule an ancestor already disabled, nor a re-enable", () => {
    const inherited = {
      "/Doc/GrpHdr": { constraintOverrides: { R1: { disabled: true } } },
    }
    // Own silently inherits the disable → nothing; own re-enables → not looser.
    expect(
      run(
        { "/Doc/GrpHdr": { constraintOverrides: { R1: { disabled: true } } } },
        inherited
      )
    ).toEqual([])
    expect(
      run(
        { "/Doc/GrpHdr": { constraintOverrides: { R1: { disabled: false } } } },
        inherited
      )
    ).toEqual([])
  })

  describe("parent message version", () => {
    /** Project a clean leaf under a parent targeting `parentIdentifier`. */
    function runUnderParent(parentIdentifier: string) {
      const parent: MessageImplementationGuide = {
        id: "parent",
        name: "Parent",
        version: "1.0",
        messageIdentifier: parentIdentifier,
        elementOverrides: {},
      }
      const mig: MessageImplementationGuide = {
        id: "epc",
        name: "EPC",
        version: "1.0",
        messageIdentifier: "pacs.008.001.08",
        parent: { kind: "id", id: "parent" },
        elementOverrides: {},
      }
      return validateMigConsistency(projectMig(MESSAGE, [parent, mig]))
    }

    it("flags a parent targeting another version of the same message", () => {
      expect(runUnderParent("pacs.008.001.09")).toEqual([
        {
          path: "",
          elementName: "Parent",
          field: "Message version",
          message: expect.stringMatching(
            /Parent:1\.0 targets pacs\.008\.001\.09, not pacs\.008\.001\.08/
          ),
          kind: "chain",
          orphan: true,
        },
      ])
    })

    it("flags a parent targeting a different message family", () => {
      expect(runUnderParent("pain.001.001.09")).toHaveLength(1)
    })

    it("says nothing when parent and child target the same message", () => {
      expect(runUnderParent("pacs.008.001.08")).toEqual([])
    })

    it("says nothing for a MIG with no parent", () => {
      expect(run({})).toEqual([])
    })
  })
})
