import { describe, expect, it } from "vitest"
import type { MessageElement } from "@/core/types/types"
import { clashingRuleNames } from "./ruleNameClash"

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
