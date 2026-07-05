import { describe, expect, it } from "vitest"
import {
  arraysEqual,
  FIELD_KEYS,
  FIELD_SPECS,
  FIELDS,
  fieldBaseline,
  fieldValue,
  NUMERIC_FIELD_SPECS,
  TYPE_FACET_KEYS,
} from "./fields"
import type { MessageElement } from "@/core/types/types"

function el(overrides: Partial<MessageElement> = {}): MessageElement {
  return {
    id: "x",
    name: "X",
    xmlTag: "X",
    isAttribute: false,
    definition: "iso definition",
    minOccurs: 1,
    maxOccurs: 1,
    typeId: "",
    type: "Max35Text",
    baseType: "Text",
    minInclusive: null,
    maxInclusive: null,
    totalDigits: null,
    fractionDigits: null,
    length: null,
    minLength: null,
    maxLength: 35,
    pattern: null,
    baseValue: null,
    codes: [
      { codeName: "AAA", definition: "" },
      { codeName: "BBB", definition: "" },
    ],
    constraints: [],
    examples: ["ex1"],
    elements: [],
    ...overrides,
  }
}

describe("field registry", () => {
  it("lists fields in canonical serialization order", () => {
    expect(FIELD_KEYS).toEqual([
      "definition",
      "minOccurs",
      "maxOccurs",
      "minInclusive",
      "maxInclusive",
      "totalDigits",
      "fractionDigits",
      "minLength",
      "maxLength",
      "pattern",
      "allowedValues",
      "examples",
    ])
  })

  it("derives numeric specs with tighten directions and range partners", () => {
    const byKey = Object.fromEntries(NUMERIC_FIELD_SPECS.map((s) => [s.key, s]))
    expect(byKey.minOccurs.tightenDir).toBe("min")
    expect(byKey.maxOccurs.tightenDir).toBe("max")
    expect(byKey.maxOccurs.range).toEqual({
      minKey: "minOccurs",
      label: "Occurs",
    })
    expect(byKey.maxLength.range).toEqual({
      minKey: "minLength",
      label: "Length",
    })
    expect(byKey.maxInclusive.range).toEqual({
      minKey: "minInclusive",
      label: "Inclusive",
    })
    expect(byKey.totalDigits.tightenDir).toBe("max")
    expect(byKey.totalDigits.range).toBeUndefined()
  })

  it("derives the type facets", () => {
    expect(TYPE_FACET_KEYS).toEqual([
      "minInclusive",
      "maxInclusive",
      "totalDigits",
      "fractionDigits",
      "minLength",
      "maxLength",
      "pattern",
      "allowedValues",
    ])
  })

  it("marks the value-restricting fields as constraining", () => {
    expect(FIELD_SPECS.filter((s) => s.constraining).map((s) => s.key)).toEqual(
      [
        "minOccurs",
        "maxOccurs",
        "minInclusive",
        "maxInclusive",
        "totalDigits",
        "fractionDigits",
        "minLength",
        "maxLength",
        "pattern",
        "allowedValues",
      ]
    )
    // Descriptive fields only document the element; dropping one loosens nothing.
    expect(FIELDS.definition.constraining).toBeUndefined()
    expect(FIELDS.examples.constraining).toBeUndefined()
  })

  it("applies fields by base type", () => {
    const text = el()
    expect(FIELDS.minLength.appliesTo(text)).toBe(true)
    expect(FIELDS.totalDigits.appliesTo(text)).toBe(false)
    expect(FIELDS.allowedValues.appliesTo(text)).toBe(true)
    const amount = el({ baseType: "Amount" })
    expect(FIELDS.totalDigits.appliesTo(amount)).toBe(true)
    expect(FIELDS.minLength.appliesTo(amount)).toBe(false)
    const complex = el({ baseType: null })
    expect(FIELDS.examples.appliesTo(complex)).toBe(false)
    expect(FIELDS.definition.appliesTo(complex)).toBe(true)
    expect(FIELDS.minOccurs.appliesTo(complex)).toBe(true)
  })

  describe("fieldBaseline (inherited-else-ISO)", () => {
    it("falls back to the ISO element, with the length fallback", () => {
      const e = el({ minLength: null, maxLength: null, length: 4 })
      expect(fieldBaseline("minLength", e, undefined)).toBe(4)
      expect(fieldBaseline("maxLength", e, undefined)).toBe(4)
      expect(fieldBaseline("definition", e, undefined)).toBe("iso definition")
      expect(fieldBaseline("allowedValues", e, undefined)).toEqual([
        "AAA",
        "BBB",
      ])
    })

    it("uses the inherited value by key-presence — a stored null counts as set", () => {
      const e = el()
      expect(fieldBaseline("maxLength", e, { maxLength: 20 })).toBe(20)
      expect(fieldBaseline("maxLength", e, { maxLength: null })).toBe(null)
      expect(fieldBaseline("maxLength", e, { minLength: 1 })).toBe(35)
      expect(fieldBaseline("allowedValues", e, { allowedValues: null })).toBe(
        null
      )
    })

    it("keeps the editor conventions: inherited blank definition, corrupt numbers", () => {
      const e = el()
      expect(fieldBaseline("definition", e, { definition: null })).toBe("")
      expect(fieldBaseline("pattern", e, { pattern: null })).toBe(null)
      // A corrupt non-numeric value on a numeric facet falls back to ISO.
      expect(
        fieldBaseline("maxLength", e, {
          maxLength: "20" as unknown as number,
        })
      ).toBe(35)
    })
  })

  describe("fieldValue (last-set layer wins, else ISO)", () => {
    it("resolves across layers ancestor-first", () => {
      const e = el()
      expect(fieldValue("maxLength", e)).toBe(35)
      expect(fieldValue("maxLength", e, { maxLength: 20 })).toBe(20)
      expect(
        fieldValue("maxLength", e, { maxLength: 20 }, { maxLength: 10 })
      ).toBe(10)
      expect(fieldValue("maxLength", e, { maxLength: 20 }, undefined)).toBe(20)
      expect(
        fieldValue("maxLength", e, { maxLength: 20 }, { maxLength: null })
      ).toBe(null)
      expect(fieldValue("maxLength", e, { minOccurs: 0 })).toBe(35)
    })
  })

  it("arraysEqual is order-sensitive shallow equality", () => {
    expect(arraysEqual(["a", "b"], ["a", "b"])).toBe(true)
    expect(arraysEqual(["a", "b"], ["b", "a"])).toBe(false)
    expect(arraysEqual([], [])).toBe(true)
    expect(arraysEqual(["a"], ["a", "b"])).toBe(false)
  })
})
