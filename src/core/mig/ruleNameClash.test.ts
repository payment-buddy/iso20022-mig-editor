import { describe, expect, it } from "vitest"
import type {
  ERepository,
  MessageElement,
  MigDocument,
} from "@/core/types/types"
import { clashingRuleNames, rejectRuleNameClashes } from "./ruleNameClash"

function el(
  xmlTag: string,
  over: Partial<MessageElement> = {}
): MessageElement {
  return {
    id: xmlTag,
    name: xmlTag,
    xmlTag,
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
    ...over,
  }
}

const GRP_HDR = el("GrpHdr", {
  constraints: [
    { name: "R1", definition: "std" },
    { name: "R2", definition: "std" },
  ],
})

const REPO: ERepository = {
  businessAreas: [
    {
      name: "Payments Clearing",
      code: "pacs",
      definition: "",
      messages: [
        {
          name: "CreditTransferV08",
          shortCode: "pacs.008",
          identifier: "pacs.008.001.08",
          rootElement: el("Doc", { elements: [GRP_HDR, el("Amt")] }),
        },
      ],
    },
  ],
}

function doc(
  name: string,
  elementOverrides: MigDocument["elementOverrides"],
  messageIdentifier = "pacs.008.001.08"
): MigDocument {
  return { name, version: "1", messageIdentifier, elementOverrides }
}

const rule = { definition: "mine" }

describe("clashingRuleNames", () => {
  it("names the added rules a standard rule of the element already has", () => {
    expect(
      clashingRuleNames(
        { additionalConstraints: { R2: rule, Extra: rule, R1: rule } },
        GRP_HDR
      )
    ).toEqual(["R2", "R1"])
  })

  it("finds none where the names differ, or nothing is added", () => {
    expect(
      clashingRuleNames({ additionalConstraints: { Extra: rule } }, GRP_HDR)
    ).toEqual([])
    // An overlay on R1 is not a second R1.
    expect(
      clashingRuleNames(
        { constraintOverrides: { R1: { disabled: true } } },
        GRP_HDR
      )
    ).toEqual([])
  })
})

describe("rejectRuleNameClashes", () => {
  const from = (source: string, ...docs: MigDocument[]) =>
    docs.map((d) => ({ doc: d, source }))

  it("passes documents whose added rules have names of their own", () => {
    const entries = from(
      "a.yaml",
      doc("A", { "/Doc/GrpHdr": { additionalConstraints: { Extra: rule } } }),
      // R1 is a standard rule of GrpHdr, not of Amt.
      doc("B", { "/Doc/Amt": { additionalConstraints: { R1: rule } } })
    )
    expect(rejectRuleNameClashes(entries, REPO)).toEqual({
      entries,
      errors: [],
    })
  })

  it("rejects a document that adds a rule under a standard rule's name", () => {
    const entries = from(
      "a.yaml",
      doc("A", { "/Doc/GrpHdr": { additionalConstraints: { R1: rule } } }),
      doc("B", {})
    )
    const out = rejectRuleNameClashes(entries, REPO)
    expect(out.entries.map((e) => e.doc.name)).toEqual(["B"])
    expect(out.errors).toEqual([
      'a.yaml: "A:1" adds a rule named "R1" at /Doc/GrpHdr, where ' +
        "pacs.008.001.08 already has one — not imported.",
    ])
  })

  it("reports every clash of a rejected document", () => {
    const entries = from(
      "a.yaml",
      doc("A", {
        "/Doc/GrpHdr": { additionalConstraints: { R1: rule, R2: rule } },
      })
    )
    expect(rejectRuleNameClashes(entries, REPO).errors).toHaveLength(2)
  })

  it("cannot judge a message or a path the repository doesn't have", () => {
    const entries = from(
      "a.yaml",
      doc(
        "A",
        { "/Doc/GrpHdr": { additionalConstraints: { R1: rule } } },
        "pacs.008.001.99"
      ),
      doc("B", { "/Doc/Gone": { additionalConstraints: { R1: rule } } })
    )
    expect(rejectRuleNameClashes(entries, REPO)).toEqual({
      entries,
      errors: [],
    })
  })
})
