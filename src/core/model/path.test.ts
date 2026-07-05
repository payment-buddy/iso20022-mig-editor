import { describe, expect, it } from "vitest"
import type { MessageElement } from "@/core/types/types"
import {
  constraintPath,
  constraintRef,
  createPathIndex,
  parseNodeRef,
} from "./path"

function el(
  xmlTag: string,
  children: MessageElement[] = [],
  isAttribute = false
): MessageElement {
  return {
    id: xmlTag,
    name: xmlTag,
    xmlTag,
    isAttribute,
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
    elements: children,
  }
}

const CCY = el("Ccy", [], true)
const AMT = el("Amt", [CCY])
const ROOT = el("Document", [el("GrpHdr", [el("MsgId")]), AMT])

describe("ElementPath", () => {
  it("spells the v1 canonical xmlPath", () => {
    const paths = createPathIndex(ROOT)
    expect(paths.root.canonical).toBe("/Document")
    const amt = paths.child(paths.root, AMT)
    expect(amt.canonical).toBe("/Document/Amt")
    expect(paths.child(amt, CCY).canonical).toBe("/Document/Amt/Ccy")
  })

  it("carries the attribute/element kind the canonical string can't", () => {
    const paths = createPathIndex(ROOT)
    const ccy = paths.child(paths.child(paths.root, AMT), CCY)
    expect(ccy.leaf).toEqual({ tag: "Ccy", isAttribute: true })
    expect(ccy.steps.map((s) => s.tag)).toEqual(["Document", "Amt", "Ccy"])
    expect(ccy.steps.map((s) => s.isAttribute)).toEqual([false, false, true])
  })

  it("links each path to its parent, up to a null root", () => {
    const paths = createPathIndex(ROOT)
    const ccy = paths.child(paths.child(paths.root, AMT), CCY)
    expect(ccy.parent?.canonical).toBe("/Document/Amt")
    expect(ccy.parent?.parent).toBe(paths.root)
    expect(paths.root.parent).toBeNull()
  })

  it("interns: revisiting a path (the element graph is a DAG) reuses the object", () => {
    const paths = createPathIndex(ROOT)
    const first = paths.child(paths.root, AMT)
    expect(paths.child(paths.root, AMT)).toBe(first)
    expect(paths.lookup("/Document/Amt")).toBe(first)
    expect(paths.lookup("/Document/Nope")).toBeUndefined()
  })
})

describe("constraint refs", () => {
  it("names a rule in its own namespace, not the element's", () => {
    const paths = createPathIndex(ROOT)
    const ref = constraintRef(paths.child(paths.root, AMT), "AmtRule")
    expect(ref.canonical).toBe("/Document/Amt#AmtRule")
    expect(ref.element.canonical).toBe("/Document/Amt")
    expect(ref.name).toBe("AmtRule")
  })

  it("a rule named like a sibling element no longer collides with it", () => {
    // v1 spelled both "/Document/Amt/Ccy" — the rule and the attribute.
    const paths = createPathIndex(ROOT)
    const amt = paths.child(paths.root, AMT)
    expect(constraintPath(amt.canonical, "Ccy")).not.toBe(
      paths.child(amt, CCY).canonical
    )
  })

  it("parses either namespace back apart without the message", () => {
    expect(parseNodeRef("/Document/Amt")).toEqual({
      kind: "element",
      path: "/Document/Amt",
    })
    expect(parseNodeRef("/Document/Amt#AmtRule")).toEqual({
      kind: "constraint",
      path: "/Document/Amt",
      name: "AmtRule",
    })
  })
})
