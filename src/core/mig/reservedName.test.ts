import { describe, expect, it } from "vitest"
import { isReservedName } from "./reservedName"

describe("isReservedName", () => {
  it("refuses the names a plain object answers to on its own", () => {
    for (const name of ["__proto__", "constructor", "toString", "valueOf"])
      expect(isReservedName(name)).toBe(true)
  })

  it("lets every other name through, near misses included", () => {
    for (const name of ["R1", "", "proto", "__proto", "Constructor", "length"])
      expect(isReservedName(name)).toBe(false)
  })
})
