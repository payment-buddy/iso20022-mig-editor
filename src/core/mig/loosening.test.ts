import { describe, expect, it } from "vitest"
import { loosens, looseningWarning } from "./loosening"

describe("loosens", () => {
  it("orders a numeric facet by its tighten direction", () => {
    expect(loosens("minOccurs", 1, 0)).toBe(true)
    expect(loosens("minOccurs", 1, 2)).toBe(false) // raising a min tightens
    expect(loosens("maxLength", 35, 50)).toBe(true)
    expect(loosens("maxLength", 35, 20)).toBe(false) // lowering a max tightens
    expect(loosens("fractionDigits", 2, 5)).toBe(true)
  })

  it("treats no limit as the loosest value of any restricting field", () => {
    expect(loosens("maxOccurs", 1, null)).toBe(true)
    expect(loosens("maxLength", 35, null)).toBe(true)
    expect(loosens("minLength", 5, null)).toBe(true)
    expect(loosens("pattern", "[A-Z]+", null)).toBe(true)
    expect(loosens("allowedValues", ["ACTV", "INAC"], null)).toBe(true)
    expect(loosens("allowedValues", ["ACTV", "INAC"], [])).toBe(true)
  })

  it("is silent when a limit is set where there was none", () => {
    expect(loosens("maxLength", null, 50)).toBe(false)
    expect(loosens("maxOccurs", null, 1)).toBe(false)
    expect(loosens("pattern", null, "[A-Z]+")).toBe(false)
    expect(loosens("allowedValues", [], ["ACTV"])).toBe(false)
    expect(loosens("allowedValues", null, ["ACTV"])).toBe(false)
  })

  it("is silent when nothing changes — what a reset leaves behind", () => {
    expect(loosens("maxLength", 35, 35)).toBe(false)
    expect(loosens("maxLength", null, null)).toBe(false)
    expect(loosens("pattern", "[A-Z]+", "[A-Z]+")).toBe(false)
    expect(loosens("allowedValues", ["ACTV"], ["ACTV"])).toBe(false)
  })

  it("does not order two patterns or two allowed-values lists", () => {
    expect(loosens("pattern", "[A-Z]+", ".*")).toBe(false)
    // A MIG may enumerate values the list below doesn't have.
    expect(loosens("allowedValues", ["ACTV"], ["ACTV", "NEW"])).toBe(false)
  })

  it("never counts a field that only describes the element", () => {
    expect(loosens("definition", "text", null)).toBe(false)
    expect(loosens("examples", ["a"], null)).toBe(false)
  })
})

describe("looseningWarning", () => {
  it("names both values when a bound moves the loose way", () => {
    expect(looseningWarning("minOccurs", 1, 0)).toMatch(
      /looser than the original: min occurs 0 is below 1/i
    )
    expect(looseningWarning("maxLength", 35, 50)).toMatch(
      /max length 50 is above 35/i
    )
  })

  it("says which limit a removal took away", () => {
    expect(looseningWarning("maxOccurs", 1, null)).toMatch(
      /looser than the original: the max occurs limit of 1 is removed/i
    )
    expect(looseningWarning("pattern", "[A-Z]+", null)).toMatch(
      /the pattern restriction is removed/i
    )
    expect(looseningWarning("allowedValues", ["ACTV"], null)).toMatch(
      /the allowed values restriction is removed/i
    )
  })

  it("is null when the value does not loosen", () => {
    expect(looseningWarning("maxLength", 35, 20)).toBeNull()
    expect(looseningWarning("maxLength", null, 50)).toBeNull()
    expect(looseningWarning("maxLength", 35, 35)).toBeNull()
  })
})
