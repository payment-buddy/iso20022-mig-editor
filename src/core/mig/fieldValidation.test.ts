import { describe, expect, it } from "vitest"
import type { ElementOverride, MessageElement } from "@/core/types/types"
import {
  createExampleValidator,
  createLeafValidator,
  createValueValidator,
  patternWarning,
  rangeWarning,
} from "./fieldValidation"

function el(props: Partial<MessageElement> = {}): MessageElement {
  return {
    id: "x",
    name: "x",
    xmlTag: "x",
    isAttribute: false,
    definition: "",
    minOccurs: 1,
    maxOccurs: 1,
    typeId: "",
    type: "",
    baseType: "Text",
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

describe("createValueValidator", () => {
  it("accepts any value when no facets constrain it", () => {
    const v = createValueValidator(el(), undefined)
    expect(v("anything")).toBeNull()
  })

  it("flags values shorter or longer than the length bounds", () => {
    const v = createValueValidator(
      el({ minLength: 2, maxLength: 4 }),
      undefined
    )
    expect(v("a")).toMatch(/shorter than min length 2/i)
    expect(v("abcde")).toMatch(/longer than max length 4/i)
    expect(v("abc")).toBeNull()
  })

  it("treats an exact length as both bounds", () => {
    const v = createValueValidator(el({ length: 3 }), undefined)
    expect(v("ab")).toMatch(/shorter/i)
    expect(v("abcd")).toMatch(/longer/i)
    expect(v("abc")).toBeNull()
  })

  it("anchors and tests the pattern", () => {
    const v = createValueValidator(el({ pattern: "[A-Z]{3}" }), undefined)
    expect(v("ABC")).toBeNull()
    expect(v("abc")).toMatch(/does not match pattern/i)
    expect(v("ABCD")).toMatch(/does not match pattern/i) // anchored, no partial match
  })

  it("uses the override value, and a null override removes the constraint", () => {
    const e = el({ maxLength: 4 })
    expect(createValueValidator(e, { maxLength: 2 })("abc")).toMatch(
      /longer than max length 2/i
    )
    // null = remove the max-length constraint → long values are fine again.
    expect(createValueValidator(e, { maxLength: null })("abcdef")).toBeNull()
  })

  it("does not flag when the pattern is unparseable", () => {
    const v = createValueValidator(el({ pattern: "[" }), undefined)
    expect(v("anything")).toBeNull()
    // The verdict on the pattern is kept; a second value gets the same answer.
    expect(v("something else")).toBeNull()
  })

  it("judges each value on its own when one validator checks many", () => {
    const v = createValueValidator(el({ pattern: "[A-Z]{3}" }), undefined)
    expect(v("EUR")).toBeNull()
    expect(v("eur")).toMatch(/does not match pattern/i)
    expect(v("USD")).toBeNull()
  })

  it("flags values exceeding the total/fraction-digit facets", () => {
    const v = createValueValidator(
      el({ baseType: "Amount", totalDigits: 5, fractionDigits: 2 }),
      undefined
    )
    expect(v("123.45")).toBeNull() // 5 total, 2 fraction
    expect(v("1.234")).toMatch(/more than 2 fraction digits/i)
    expect(v("123456")).toMatch(/more than 5 total digits/i)
  })

  it("counts significant digits only (leading/trailing zeros don't count)", () => {
    const v = createValueValidator(
      el({ baseType: "Amount", totalDigits: 3, fractionDigits: 1 }),
      undefined
    )
    expect(v("1.50")).toBeNull() // trailing fraction zero ignored → 1 fraction digit
    expect(v("007.0")).toBeNull() // leading int zeros + trailing fraction zero ignored → 7
    expect(v("100")).toBeNull() // 3 total digits (trailing int zeros are significant)
  })

  it("skips the digit facets for non-decimal values", () => {
    const v = createValueValidator(
      el({ baseType: "Amount", totalDigits: 2 }),
      undefined
    )
    expect(v("ACTV")).toBeNull()
  })

  it("uses the effective (override) digit facets", () => {
    const e = el({ baseType: "Amount", fractionDigits: 4 })
    expect(createValueValidator(e, { fractionDigits: 2 })("1.234")).toMatch(
      /more than 2 fraction/i
    )
    expect(
      createValueValidator(e, { fractionDigits: null })("1.23456")
    ).toBeNull()
  })

  it("satisfies the ElementOverride type at the call site", () => {
    const override: ElementOverride = { minLength: 5 }
    expect(createValueValidator(el(), override)("abc")).toMatch(/shorter/i)
  })
})

describe("createExampleValidator", () => {
  const codes = (...names: string[]) =>
    names.map((codeName) => ({ codeName, definition: "" }))
  /** A closed (non-external) code set element. */
  const codeSet = (...names: string[]) =>
    el({ baseType: "CodeSet", type: "Status1Code", codes: codes(...names) })

  it("accepts an example that is one of the allowed values", () => {
    const v = createExampleValidator(codeSet("ACTV", "INAC"), undefined)
    expect(v("ACTV")).toBeNull()
  })

  it("flags an example outside the ISO code set", () => {
    const v = createExampleValidator(codeSet("ACTV", "INAC"), undefined)
    expect(v("NEW")).toMatch(/not an allowed value/i)
  })

  it("holds examples to the MIG-restricted list, not the ISO one", () => {
    const e = codeSet("ACTV", "INAC")
    const v = createExampleValidator(e, { allowedValues: ["ACTV"] })
    expect(v("ACTV")).toBeNull()
    // Still a standard code, but this MIG no longer allows it.
    expect(v("INAC")).toMatch(/not an allowed value/i)
    // A value the MIG added beyond the standard set is allowed (the list is
    // enforced as written — its items are never checked against ISO).
    expect(
      createExampleValidator(e, { allowedValues: ["NEW"] })("NEW")
    ).toBeNull()
  })

  it("checks nothing when the element is not enumerated", () => {
    expect(createExampleValidator(el(), undefined)("anything")).toBeNull()
  })

  it("checks nothing once the chain removed the list", () => {
    // `allowedValues: null` drops the restriction entirely — not even the ISO
    // code set survives it (MIG_FORMAT §5), so any example passes.
    const v = createExampleValidator(codeSet("ACTV"), { allowedValues: null })
    expect(v("NEW")).toBeNull()
  })

  it("holds an example to the inclusive range", () => {
    const e = el({ baseType: "Amount", minInclusive: 1, maxInclusive: 1000 })
    expect(createExampleValidator(e, undefined)("500")).toBeNull()
    expect(createExampleValidator(e, undefined)("5000")).toMatch(
      /above the maximum 1000/i
    )
    expect(createExampleValidator(e, { minInclusive: 100 })("50")).toMatch(
      /below the minimum 100/i
    )
  })

  it("waives the check for an untouched external code set", () => {
    // The ISO snapshot of an open set isn't exhaustive, so a value beyond it
    // isn't wrong…
    const e = el({
      baseType: "CodeSet",
      type: "ExternalPurpose1Code",
      codes: codes("CASH", "SALA"),
    })
    expect(createExampleValidator(e, undefined)("SUPP")).toBeNull()
    // …but a MIG that restricts the list is enforced as written.
    expect(
      createExampleValidator(e, { allowedValues: ["CASH"] })("SUPP")
    ).toMatch(/not an allowed value/i)
  })

  it("reports a facet violation ahead of the membership check", () => {
    const v = createExampleValidator(codeSet("ACTV"), { maxLength: 2 })
    expect(v("NEW")).toMatch(/longer than max length 2/i)
  })
})

describe("createLeafValidator", () => {
  it("returns every violation, facets first", () => {
    const e = el({
      baseType: "CodeSet",
      type: "Status1Code",
      codes: [{ codeName: "ACTV", definition: "" }],
      maxLength: 2,
    })
    expect(createLeafValidator(e, undefined)("NEW")).toEqual([
      expect.stringMatching(/longer than max length 2/i),
      expect.stringMatching(/not an allowed value/i),
    ])
  })

  it("reports both ends of an inverted range at once", () => {
    const e = el({ baseType: "Amount", minInclusive: 10, maxInclusive: 5 })
    expect(createLeafValidator(e, undefined)("7")).toEqual([
      expect.stringMatching(/below the minimum 10/i),
      expect.stringMatching(/above the maximum 5/i),
    ])
  })

  it("calls an empty value under a numeric facet not a number, never zero", () => {
    const empty = [expect.stringMatching(/empty value is not a number/i)]
    // Zero would sit inside this range, and below the next one's minimum.
    const around = el({ baseType: "Amount", minInclusive: -5, maxInclusive: 5 })
    expect(createLeafValidator(around, undefined)("")).toEqual(empty)
    const above = el({ baseType: "Amount", minInclusive: 1 })
    expect(createLeafValidator(above, undefined)("  ")).toEqual(empty)
    // The digit facets mark a number as well as a range does.
    const digits = el({ baseType: "Amount", totalDigits: 18 })
    expect(createLeafValidator(digits, undefined)("")).toEqual(empty)
    expect(createLeafValidator(el(), { fractionDigits: 2 })("")).toEqual(empty)
  })

  it("lets an empty value be once the chain removed the numeric facets", () => {
    const e = el({ baseType: "Amount", minInclusive: 1, totalDigits: 18 })
    const removed = { minInclusive: null, totalDigits: null }
    expect(createLeafValidator(e, removed)("")).toEqual([])
    expect(createLeafValidator(el(), undefined)("")).toEqual([])
  })

  it("says nothing about a value that satisfies everything", () => {
    const e = el({ baseType: "Amount", minInclusive: 1, fractionDigits: 2 })
    expect(createLeafValidator(e, undefined)("12.34")).toEqual([])
  })
})

describe("rangeWarning", () => {
  it("warns when max is below min, otherwise silent", () => {
    expect(rangeWarning("Length", 5, 3)).toMatch(/max 3 is below min 5/i)
    expect(rangeWarning("Length", 3, 5)).toBeNull()
    expect(rangeWarning("Length", 5, 5)).toBeNull()
    expect(rangeWarning("Length", null, 3)).toBeNull()
  })
})

describe("patternWarning", () => {
  it("flags an unparseable regular expression", () => {
    expect(patternWarning("[A-Z")).toMatch(/invalid pattern/i)
    expect(patternWarning("[A-Z]+")).toBeNull()
    expect(patternWarning("")).toBeNull()
    expect(patternWarning(null)).toBeNull()
  })
})
