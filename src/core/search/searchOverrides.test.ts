import { describe, expect, it } from "vitest"
import { el, messageOf } from "@/core/mig/__fixtures__/messageFixture"
import type {
  ERepository,
  MessageImplementationGuide,
} from "@/core/types/types"
import { searchOverrides } from "./searchOverrides"

const MESSAGE = messageOf(
  el("Document", { name: "Document" }, [
    el("Dbtr", { name: "Debtor", baseType: "Text", maxLength: 140 }),
    el("Cdtr", { name: "Creditor", baseType: "Text", maxLength: 140 }),
  ])
)

const REPO: ERepository = {
  businessAreas: [
    { name: "Payments", code: "pacs", definition: "", messages: [MESSAGE] },
  ],
}

const mig = (
  name: string,
  elementOverrides: MessageImplementationGuide["elementOverrides"]
): MessageImplementationGuide => ({
  id: name,
  name,
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides,
})

const MIGS = [
  mig("EPC", {
    "/Document/Dbtr": { maxLength: 70, minOccurs: 1 },
    "/Document/Cdtr": { definition: "The creditor" },
  }),
  mig("CSM", { "/Document/Cdtr": { maxLength: 35 } }),
]

const found = (query: string) =>
  searchOverrides(REPO, MIGS, query).map(
    (h) => `${h.migName} ${h.elementName} ${h.label} ${h.iso}→${h.value}`
  )

describe("searchOverrides", () => {
  it("finds every MIG overriding a named field", () => {
    expect(found("max length")).toEqual([
      "CSM Creditor Max length 140→35",
      "EPC Debtor Max length 140→70",
    ])
  })

  it("matches the field key as well as its label", () => {
    expect(found("maxlength")).toEqual(found("max length"))
  })

  it("brings every overridden field when the query names the element", () => {
    expect(found("debtor")).toEqual([
      "EPC Debtor Min occurs 1→1",
      "EPC Debtor Max length 140→70",
    ])
  })

  it("matches an element by its XML tag too", () => {
    expect(found("dbtr")).toEqual(found("debtor"))
  })

  it("reads a tri-state null as cleared, not as an absent override", () => {
    const cleared = [mig("Clr", { "/Document/Dbtr": { maxLength: null } })]
    expect(searchOverrides(REPO, cleared, "max length")[0]).toMatchObject({
      iso: "140",
      value: "cleared",
    })
  })

  it("keeps a hit whose path the message no longer has", () => {
    const orphan = [mig("Old", { "/Document/Gone": { maxLength: 10 } })]
    expect(searchOverrides(REPO, orphan, "max length")[0]).toMatchObject({
      elementName: "Gone",
      iso: "—",
      value: "10",
    })
  })

  it("ignores composite override keys — only registry fields are searchable state", () => {
    const composite = [
      mig("Ann", {
        "/Document/Dbtr": {
          annotations: { Note: "max length is fine" },
          additionalConstraints: { R: { definition: "max length rule" } },
        },
      }),
    ]
    expect(searchOverrides(REPO, composite, "max length")).toEqual([])
  })

  it("returns nothing below the minimum query length", () => {
    expect(searchOverrides(REPO, MIGS, "ma")).toEqual([])
  })

  it("orders by MIG, then path, then serialization order", () => {
    // "tor" matches both Debtor and Creditor by name, so every hit is in play.
    const hits = searchOverrides(REPO, MIGS, "tor")
    expect(hits.map((h) => [h.migName, h.xmlPath, h.field])).toEqual([
      ["CSM", "/Document/Cdtr", "maxLength"],
      ["EPC", "/Document/Cdtr", "definition"],
      ["EPC", "/Document/Dbtr", "minOccurs"],
      ["EPC", "/Document/Dbtr", "maxLength"],
    ])
  })
})
