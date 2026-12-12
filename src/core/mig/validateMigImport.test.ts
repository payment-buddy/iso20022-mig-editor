import { describe, expect, it } from "vitest"
import { validateMigImport } from "./validateMigImport"

const base = {
  name: "EPC",
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {},
}

describe("validateMigImport", () => {
  it("accepts a minimal valid MIG", () => {
    expect(validateMigImport(base)).toEqual({ ok: true, doc: base })
  })

  it("accepts tri-state null facets and additional constraints", () => {
    const mig = {
      ...base,
      elementOverrides: {
        "/Doc/Amt": {
          maxLength: null,
          additionalConstraints: { R: { definition: "" } },
        },
      },
    }
    expect(validateMigImport(mig)).toEqual({ ok: true, doc: mig })
  })

  it("accepts a disabled added constraint (`enabled: false`)", () => {
    const mig = {
      ...base,
      elementOverrides: {
        "/Doc/Amt": {
          additionalConstraints: { R: { definition: "", enabled: false } },
        },
      },
    }
    expect(validateMigImport(mig)).toEqual({ ok: true, doc: mig })
  })

  it("accepts constraintOverrides with a tri-state expression", () => {
    const mig = {
      ...base,
      elementOverrides: {
        "/Doc/Amt": {
          constraintOverrides: {
            R1: { expression: "a > 0" },
            R2: { expression: null },
          },
        },
      },
    }
    expect(validateMigImport(mig)).toEqual({ ok: true, doc: mig })
  })

  it("accepts and strips formatVersion: 1", () => {
    const result = validateMigImport({ formatVersion: 1, ...base })
    expect(result.ok && result.doc).toEqual(base)
  })

  it("accepts an absent formatVersion (treated as the current format)", () => {
    const result = validateMigImport({ ...base })
    expect(result.ok && result.doc).toEqual(base)
  })

  it("rejects an unsupported formatVersion with a clear error", () => {
    for (const bad of [2, 0, "1", null]) {
      const result = validateMigImport({ formatVersion: bad, ...base })
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.errors[0]).toMatch(/Unsupported formatVersion/)
        expect(result.errors[0]).toContain("reads MIG format 1")
      }
    }
  })

  it("rejects missing required fields with readable errors", () => {
    const result = validateMigImport({ name: "EPC", elementOverrides: {} })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors.join("\n")).toMatch(/version/i)
    expect(result.errors.join("\n")).toMatch(/messageIdentifier/i)
  })

  it("reports the path of a wrongly typed override facet", () => {
    const result = validateMigImport({
      ...base,
      elementOverrides: { "/Doc/Amt": { maxLength: "thirty" } },
    })
    expect(result.ok).toBe(false)
    if (result.ok) return
    expect(result.errors[0]).toMatch(/elementOverrides\.\/Doc\/Amt\.maxLength/)
  })

  it("rejects non-objects", () => {
    expect(validateMigImport("nope").ok).toBe(false)
    expect(validateMigImport(null).ok).toBe(false)
    expect(validateMigImport(42).ok).toBe(false)
  })
})

describe("validateMigImport — values the shape alone would let through", () => {
  const errorsOf = (value: unknown) => {
    const result = validateMigImport(value)
    return result.ok ? [] : result.errors
  }
  const withOverride = (override: Record<string, unknown>) => ({
    ...base,
    elementOverrides: { "/Doc/Amt": override },
  })

  it("rejects an empty or blank name and version", () => {
    expect(errorsOf({ ...base, name: "" })[0]).toMatch(/^name: /)
    expect(errorsOf({ ...base, name: "  " })[0]).toMatch(/^name: /)
    expect(errorsOf({ ...base, version: "" })[0]).toMatch(/^version: /)
  })

  it("rejects a colon in the name, which would make name:version ambiguous", () => {
    // "A:B" + "1" and "A" + "B:1" would both be the key "A:B:1".
    expect(errorsOf({ ...base, name: "A:B" })[0]).toMatch(/^name: .*":"/)
    // The version is everything after the first colon, so it may hold one.
    expect(validateMigImport({ ...base, version: "2024:rev1" }).ok).toBe(true)
  })

  it("rejects negative and fractional counts", () => {
    for (const field of [
      "minOccurs",
      "maxOccurs",
      "totalDigits",
      "fractionDigits",
      "minLength",
      "maxLength",
    ]) {
      expect(errorsOf(withOverride({ [field]: -1 })), field).toHaveLength(1)
      expect(errorsOf(withOverride({ [field]: 1.5 })), field).toHaveLength(1)
      expect(validateMigImport(withOverride({ [field]: 0 })).ok).toBe(true)
      expect(validateMigImport(withOverride({ [field]: null })).ok).toBe(true)
    }
  })

  it("leaves value bounds free to be negative or fractional", () => {
    const mig = withOverride({ minInclusive: -0.5, maxInclusive: 99.99 })
    expect(validateMigImport(mig)).toEqual({ ok: true, doc: mig })
  })

  it("reads an empty list as absent, not as a key holding undefined", () => {
    const result = validateMigImport(
      withOverride({ allowedValues: [], examples: [], maxLength: 5 })
    )
    expect(result.ok).toBe(true)
    if (!result.ok) return
    const override = result.doc.elementOverrides["/Doc/Amt"]
    expect(override).toEqual({ maxLength: 5 })
    // Merges go by key presence, so the keys themselves must be gone.
    expect(Object.keys(override)).toEqual(["maxLength"])
  })

  describe("reserved names", () => {
    // What YAML hands over for a `__proto__:` key: an own property. An object
    // literal would set the prototype instead and show nothing.
    const keyed = (name: string, value: unknown) =>
      Object.fromEntries([[name, value]])

    it("rejects a rule named __proto__ instead of losing it", () => {
      const result = validateMigImport(
        withOverride({
          additionalConstraints: keyed("__proto__", { definition: "x" }),
        })
      )
      expect(result).toEqual({
        ok: false,
        errors: [
          'elementOverrides./Doc/Amt.additionalConstraints: "__proto__" ' +
            "cannot be used as a name",
        ],
      })
    })

    it("rejects it wherever a name is a key, or declared", () => {
      const result = validateMigImport({
        ...base,
        elementAnnotationNames: ["Usage", "__proto__"],
        constraintAnnotationNames: ["constructor"],
        elementOverrides: {
          "/Doc/Amt": {
            annotations: keyed("__proto__", "x"),
            additionalConstraints: {
              R: { definition: "", annotations: keyed("toString", "x") },
            },
            constraintOverrides: {
              ...keyed("valueOf", { disabled: true }),
              S: { annotations: keyed("__proto__", null) },
            },
          },
        },
      })
      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.errors).toEqual([
        'elementAnnotationNames: "__proto__" cannot be used as a name',
        'constraintAnnotationNames: "constructor" cannot be used as a name',
        'elementOverrides./Doc/Amt.annotations: "__proto__" cannot be used as a name',
        'elementOverrides./Doc/Amt.additionalConstraints.R.annotations: "toString" cannot be used as a name',
        'elementOverrides./Doc/Amt.constraintOverrides: "valueOf" cannot be used as a name',
        'elementOverrides./Doc/Amt.constraintOverrides.S.annotations: "__proto__" cannot be used as a name',
      ])
    })

    it("rejects an override keyed __proto__, which is no path", () => {
      const result = validateMigImport({
        ...base,
        elementOverrides: keyed("__proto__", { maxLength: 5 }),
      })
      expect(result).toEqual({
        ok: false,
        errors: ['elementOverrides: "__proto__" cannot be used as a path'],
      })
    })

    it("reports them beside the shape errors, and survives a wrong shape", () => {
      const result = validateMigImport({
        ...base,
        version: 3,
        elementAnnotationNames: "nope",
        elementOverrides: {
          "/Doc/Amt": {
            additionalConstraints: keyed("__proto__", { definition: "x" }),
            constraintOverrides: 7,
          },
          "/Doc/Ccy": null,
        },
      })
      expect(result.ok).toBe(false)
      if (result.ok) return
      expect(result.errors).toContain(
        'elementOverrides./Doc/Amt.additionalConstraints: "__proto__" ' +
          "cannot be used as a name"
      )
      expect(result.errors.some((e) => e.startsWith("version:"))).toBe(true)
    })
  })

  it("drops an override left empty by that", () => {
    const result = validateMigImport(withOverride({ allowedValues: [] }))
    expect(result.ok && result.doc.elementOverrides).toEqual({})
  })
})
