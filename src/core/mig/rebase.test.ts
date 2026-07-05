import { describe, expect, it } from "vitest"
import { constraint, el, messageOf } from "./__fixtures__/messageFixture"
import { applyRebase, planRebase, suggestedActions } from "./rebase"
import type {
  ERepository,
  MessageDefinition,
  MessageImplementationGuide,
} from "@/core/types/types"

const code = (codeName: string) => ({ codeName, definition: "" })

// v08: Amt (Text, maxLength 35, rules StdRule/OffRule), Sts (CodeSet), Legacy.
const V08 = messageOf(
  el("Doc", {}, [
    el("Amt", {
      baseType: "Text",
      maxLength: 35,
      constraints: [constraint("StdRule"), constraint("OffRule")],
    }),
    el("Sts", { baseType: "CodeSet", codes: [code("ACTV"), code("INAC")] }),
    el("Legacy", { baseType: "Text", maxLength: 10 }),
  ]),
  "pacs.008.001.08"
)

// v10: Amt's max length relaxed to 140 and OffRule dropped, Sts gained a code,
// Legacy is gone, Uetr is new.
const V10 = messageOf(
  el("Doc", {}, [
    el("Amt", {
      baseType: "Text",
      maxLength: 140,
      constraints: [constraint("StdRule")],
    }),
    el("Sts", {
      baseType: "CodeSet",
      codes: [code("ACTV"), code("INAC"), code("RJCT")],
    }),
    el("Uetr", { baseType: "Text", maxLength: 36 }),
  ]),
  "pacs.008.001.10"
)

const REPO: ERepository = {
  businessAreas: [
    { code: "pacs", name: "Payments", definition: "", messages: [V08, V10] },
  ],
}

const mig = (
  props: Partial<MessageImplementationGuide> = {}
): MessageImplementationGuide => ({
  id: "leaf",
  name: "Bank",
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {},
  ...props,
})

const plan = (
  m: MessageImplementationGuide,
  all: MessageImplementationGuide[] = [m],
  from: MessageDefinition = V08,
  to: MessageDefinition = V10
) => planRebase(m, all, from, to)

const findingAt = (m: MessageImplementationGuide, path: string) =>
  plan(m).findings.find((f) => f.path === path)

describe("planRebase", () => {
  it("flags a path the target version no longer has as an orphan, defaulting to drop", () => {
    const f = findingAt(
      mig({ elementOverrides: { "/Doc/Legacy": { maxLength: 5 } } }),
      "/Doc/Legacy"
    )!
    expect(f).toMatchObject({ orphan: true, suggested: "drop", name: "Legacy" })
    expect(f.baseline).toEqual([])
  })

  it("reports the ISO baseline shift under a declared field", () => {
    const f = findingAt(
      mig({ elementOverrides: { "/Doc/Amt": { maxLength: 20 } } }),
      "/Doc/Amt"
    )!
    expect(f.orphan).toBe(false)
    expect(f.suggested).toBe("keep")
    expect(f.baseline.map((c) => [c.label, c.kind, c.direction])).toEqual([
      ["Max length", "changed", "loosened"],
    ])
  })

  it("only reports shifts under fields the MIG actually declares", () => {
    // Sts gained a code, but this MIG says nothing about Sts.
    const p = plan(mig({ elementOverrides: { "/Doc/Amt": { minOccurs: 0 } } }))
    expect(p.findings.map((f) => f.path)).toEqual([])
    expect(p.unaffected).toBe(1)
  })

  it("predicts an override that would become redundant against the new baseline", () => {
    const f = findingAt(
      mig({ elementOverrides: { "/Doc/Amt": { maxLength: 140 } } }),
      "/Doc/Amt"
    )!
    expect(f.redundant).toEqual(["maxLength"])
  })

  it("flags an overlay on a rule the target element no longer carries", () => {
    const f = findingAt(
      mig({
        elementOverrides: {
          "/Doc/Amt": {
            constraintOverrides: {
              StdRule: { disabled: true },
              OffRule: { disabled: true },
            },
          },
        },
      }),
      "/Doc/Amt"
    )!
    expect(f.missingRules).toEqual(["OffRule"])
  })

  it("does not flag an overlay on a rule an ancestor adds", () => {
    const parent = mig({
      id: "parent",
      name: "EPC",
      elementOverrides: {
        "/Doc/Amt": { additionalConstraints: { Own: { definition: "d" } } },
      },
    })
    const leaf = mig({
      parent: { kind: "id", id: "parent" },
      elementOverrides: {
        "/Doc/Amt": { constraintOverrides: { Own: { disabled: true } } },
      },
    })
    const p = planRebase(leaf, [parent, leaf], V08, V10)
    expect(p.findings).toEqual([])
    expect(p.unaffected).toBe(1)
  })

  it("counts the elements the target version adds and drops", () => {
    const p = plan(mig())
    expect(p).toMatchObject({
      from: "pacs.008.001.08",
      to: "pacs.008.001.10",
      addedElements: 1,
      removedElements: 1,
    })
  })

  it("orders findings by the target's document order, orphans last", () => {
    const p = plan(
      mig({
        elementOverrides: {
          "/Doc/Legacy": { maxLength: 5 },
          "/Doc/Sts": { allowedValues: ["ACTV", "INAC"] },
          "/Doc/Amt": { maxLength: 20 },
        },
      })
    )
    expect(p.findings.map((f) => f.path)).toEqual([
      "/Doc/Amt",
      "/Doc/Sts",
      "/Doc/Legacy",
    ])
  })

  it("warns about a parent and a child the move would leave behind", () => {
    const parent = mig({ id: "parent", name: "EPC" })
    const leaf = mig({ parent: { kind: "id", id: "parent" } })
    const child = mig({
      id: "child",
      name: "Branch",
      parent: { kind: "id", id: "leaf" },
    })
    const warnings = planRebase(leaf, [parent, leaf, child], V08, V10).warnings
    expect(warnings).toEqual([
      "Its parent “EPC 1.0” still targets pacs.008.001.08.",
      "Its child “Branch 1.0” still targets pacs.008.001.08.",
    ])
  })

  it("says nothing about relatives that already target the new version", () => {
    const parent = mig({
      id: "parent",
      name: "EPC",
      messageIdentifier: "pacs.008.001.10",
    })
    const leaf = mig({ parent: { kind: "id", id: "parent" } })
    expect(planRebase(leaf, [parent, leaf], V08, V10).warnings).toEqual([])
  })

  it("suggests dropping only the orphans", () => {
    const p = plan(
      mig({
        elementOverrides: {
          "/Doc/Legacy": { maxLength: 5 },
          "/Doc/Amt": { maxLength: 20 },
        },
      })
    )
    expect([...suggestedActions(p)]).toEqual([
      ["/Doc/Amt", "keep"],
      ["/Doc/Legacy", "drop"],
    ])
  })
})

describe("applyRebase", () => {
  const source = mig({
    elementOverrides: {
      "/Doc/Legacy": { maxLength: 5 },
      "/Doc/Amt": { maxLength: 20 },
      "/Doc/Sts": { allowedValues: ["ACTV"] },
    },
  })

  it("moves the MIG and drops the paths resolved as drop", () => {
    const next = applyRebase(
      source,
      V10,
      new Map([["/Doc/Legacy", "drop" as const]]),
      REPO,
      [source]
    )
    expect(next.messageIdentifier).toBe("pacs.008.001.10")
    expect(Object.keys(next.elementOverrides).sort()).toEqual([
      "/Doc/Amt",
      "/Doc/Sts",
    ])
  })

  it("keeps an orphan override when the user says keep", () => {
    const next = applyRebase(
      source,
      V10,
      new Map([["/Doc/Legacy", "keep" as const]]),
      REPO,
      [source]
    )
    expect(next.elementOverrides["/Doc/Legacy"]).toEqual({ maxLength: 5 })
  })

  it("prunes overrides that the new baseline makes redundant", () => {
    const pinned = mig({ elementOverrides: { "/Doc/Amt": { maxLength: 140 } } })
    const next = applyRebase(pinned, V10, new Map(), REPO, [pinned])
    expect(next.elementOverrides).toEqual({})
  })

  it("doesn't need the MIG in the pool — that's for resolving its chain", () => {
    const next = applyRebase(source, V10, new Map(), REPO, [])
    expect(next.messageIdentifier).toBe("pacs.008.001.10")
    expect(next.elementOverrides["/Doc/Amt"]).toEqual({ maxLength: 20 })
  })

  it("leaves the source MIG untouched", () => {
    applyRebase(
      source,
      V10,
      new Map([["/Doc/Legacy", "drop" as const]]),
      REPO,
      [source]
    )
    expect(source.messageIdentifier).toBe("pacs.008.001.08")
    expect(Object.keys(source.elementOverrides)).toHaveLength(3)
  })
})
