import { describe, expect, it } from "vitest"
import { makePathOrderResolver } from "./pathOrderResolver"
import type {
  ERepository,
  MessageElement,
  MessageImplementationGuide,
} from "@/core/types/types"

function el(xmlTag: string, children: MessageElement[] = []): MessageElement {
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
    elements: children,
  }
}

function message(identifier: string, root: MessageElement) {
  return {
    name: identifier,
    identifier,
    shortCode: identifier.split(".").slice(0, 2).join("."),
    rootElement: root,
  }
}

const REPO: ERepository = {
  businessAreas: [
    {
      name: "Payments Clearing and Settlement",
      code: "pacs",
      definition: "",
      messages: [
        message("pacs.008.001.08", el("Document", [el("A"), el("B")])),
        message("pacs.009.001.08", el("Document", [el("X")])),
      ],
    },
  ],
}

const mig = (messageIdentifier: string): MessageImplementationGuide => ({
  name: "M",
  version: "1",
  messageIdentifier,
  elementOverrides: {},
})

describe("makePathOrderResolver", () => {
  it("resolves each MIG's own message into a document-order index", () => {
    const resolve = makePathOrderResolver(REPO)
    const pacs008 = resolve(mig("pacs.008.001.08"))
    const pacs009 = resolve(mig("pacs.009.001.08"))
    expect(pacs008?.get("/Document/A")).toBe(1)
    expect(pacs008?.get("/Document/B")).toBe(2)
    expect(pacs009?.get("/Document/X")).toBe(1)
    expect(pacs009?.has("/Document/A")).toBe(false)
  })

  it("returns undefined for a message not in the repository", () => {
    const resolve = makePathOrderResolver(REPO)
    expect(resolve(mig("camt.053.001.08"))).toBeUndefined()
  })

  it("indexes each message once (same map instance per identifier)", () => {
    const resolve = makePathOrderResolver(REPO)
    const first = resolve(mig("pacs.008.001.08"))
    const second = resolve(mig("pacs.008.001.08"))
    expect(first).toBeDefined()
    expect(second).toBe(first)
  })
})
