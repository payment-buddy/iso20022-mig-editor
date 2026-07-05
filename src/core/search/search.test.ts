import { describe, expect, it } from "vitest"
import { hitTargetPath, matchesQuery, normalizeQuery } from "./search"

describe("hitTargetPath", () => {
  it("targets a constraint hit's own node, in the constraint namespace", () => {
    // `#`, not `/` — a rule is not a sibling element (Stage 5).
    expect(hitTargetPath("/Doc/Amt", "constraint", "MyRule")).toBe(
      "/Doc/Amt#MyRule"
    )
  })

  it("targets the element for every other field", () => {
    expect(hitTargetPath("/Doc/Amt", "definition")).toBe("/Doc/Amt")
    expect(hitTargetPath("/Doc/Amt", "annotation", "Status")).toBe("/Doc/Amt")
    // A constraint hit with no rule name has nothing finer to point at.
    expect(hitTargetPath("/Doc/Amt", "constraint")).toBe("/Doc/Amt")
  })
})

describe("matchesQuery", () => {
  const q = normalizeQuery

  it("is a plain substring match without edge spaces", () => {
    expect(matchesQuery("instructing agent", q("struct"))).toBe(true)
    expect(matchesQuery("instructing agent", q("absent"))).toBe(false)
  })

  it("treats an edge space as a word boundary, including start and end", () => {
    expect(matchesQuery("amount due", q(" amount "))).toBe(true)
    expect(matchesQuery("total amount", q(" amount "))).toBe(true)
    expect(matchesQuery("amounts", q(" amount "))).toBe(false)
  })
})
