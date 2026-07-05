import { describe, expect, it } from "vitest"
import type { MessageImplementationGuide } from "@/core/types/types"
import {
  excludeSubtree,
  inSubtree,
  ownExclusions,
  restoreSubtree,
} from "./subtree"

const mig = (
  elementOverrides: MessageImplementationGuide["elementOverrides"]
): MessageImplementationGuide => ({
  id: "m",
  name: "M",
  version: "1",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides,
})

describe("inSubtree", () => {
  it("matches the path itself and its descendants, on segment boundaries", () => {
    expect(inSubtree("/Doc/Amt", "/Doc/Amt")).toBe(true)
    expect(inSubtree("/Doc/Amt", "/Doc/Amt/Ccy")).toBe(true)
    expect(inSubtree("/Doc/Amt", "/Doc/AmtCcy")).toBe(false)
    expect(inSubtree("/Doc/Amt", "/Doc")).toBe(false)
  })
})

describe("ownExclusions", () => {
  it("lists only the excluding overrides in the branch", () => {
    const overrides = {
      "/Doc/Amt": { maxOccurs: 0 },
      "/Doc/Amt/Ccy": { maxOccurs: 0 },
      "/Doc/Amt/Val": { maxLength: 3 }, // an override, but not an exclusion
      "/Doc/Other": { maxOccurs: 0 }, // excluded, but outside the branch
    }
    expect(ownExclusions(overrides, "/Doc/Amt")).toEqual([
      "/Doc/Amt",
      "/Doc/Amt/Ccy",
    ])
  })
})

describe("excludeSubtree", () => {
  it("writes one maxOccurs: 0 at the branch root", () => {
    const next = excludeSubtree(
      mig({ "/Doc/Amt/Ccy": { maxLength: 3 } }),
      "/Doc/Amt"
    )
    expect(next.elementOverrides).toEqual({
      "/Doc/Amt": { maxOccurs: 0 },
      "/Doc/Amt/Ccy": { maxLength: 3 },
    })
  })
})

describe("restoreSubtree", () => {
  it("clears every own exclusion in the branch and prunes emptied overrides", () => {
    const next = restoreSubtree(
      mig({
        "/Doc/Amt": { maxOccurs: 0 },
        "/Doc/Amt/Ccy": { maxOccurs: 0, maxLength: 3 },
        "/Doc/Other": { maxOccurs: 0 },
      }),
      "/Doc/Amt"
    )
    expect(next.elementOverrides).toEqual({
      "/Doc/Amt/Ccy": { maxLength: 3 },
      "/Doc/Other": { maxOccurs: 0 },
    })
  })

  it("leaves a non-zero maxOccurs override alone", () => {
    const source = mig({ "/Doc/Amt": { maxOccurs: 5 } })
    expect(restoreSubtree(source, "/Doc/Amt")).toBe(source)
  })

  it("never mutates the input", () => {
    const source = mig({ "/Doc/Amt": { maxOccurs: 0 } })
    restoreSubtree(source, "/Doc/Amt")
    expect(source.elementOverrides).toEqual({ "/Doc/Amt": { maxOccurs: 0 } })
  })
})
