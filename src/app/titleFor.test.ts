import { describe, expect, it } from "vitest"
import type { ERepository, MessageDefinition } from "@/core/types/types"
import type { Route } from "./routes"
import { APP_TITLE, titleFor } from "./titleFor"

const REPO: ERepository = {
  businessAreas: [
    {
      name: "Payments Clearing",
      code: "pacs",
      definition: "",
      messages: [
        {
          name: "CreditTransferV10",
          identifier: "pacs.008.001.10",
          shortCode: "pacs.008",
          rootElement: {
            constraints: [],
            elements: [],
          } as unknown as MessageDefinition["rootElement"],
        },
      ],
    },
  ],
}

const page = (route: Route) => {
  const title = titleFor(route, REPO)
  expect(title.endsWith(` · ${APP_TITLE}`)).toBe(true)
  return title.slice(0, -` · ${APP_TITLE}`.length)
}

describe("titleFor", () => {
  it("names the two top-level lists", () => {
    expect(page({ name: "home" })).toBe("MIGs")
    expect(page({ name: "browse" })).toBe("e-Repository")
    expect(page({ name: "browse", tab: "sets", open: "Reporting" })).toBe(
      "Message sets · e-Repository"
    )
  })

  it("names a message by the version the code resolves to", () => {
    expect(page({ name: "message", code: "pacs.008.001.10" })).toBe(
      "pacs.008.001.10 CreditTransferV10"
    )
    // A short code opens the latest version, so the title says which.
    expect(page({ name: "message", code: "pacs.008" })).toBe(
      "pacs.008.001.10 CreditTransferV10"
    )
    expect(page({ name: "message", code: "nope.999" })).toBe(
      "Message not found"
    )
  })

  it("names a MIG's screens by its name and version", () => {
    expect(page({ name: "mig", key: "EPC SCT Inst:1.0-DRAFT" })).toBe(
      "EPC SCT Inst 1.0-DRAFT"
    )
    expect(page({ name: "history", key: "EPC:1.0" })).toBe("History · EPC 1.0")
    expect(page({ name: "merge", key: "EPC:1.0" })).toBe("Merge · EPC 1.0")
    expect(page({ name: "compare", a: "EPC:1.0", b: "CSM:2.0" })).toBe(
      "Compare EPC 1.0 ↔ CSM 2.0"
    )
  })

  it("splits a key at its last colon, so a colon in the name survives", () => {
    expect(page({ name: "mig", key: "EPC: SCT:1.0" })).toBe("EPC: SCT 1.0")
  })

  it("names the remaining screens", () => {
    expect(page({ name: "trash" })).toBe("Trash")
    expect(page({ name: "reset" })).toBe("Reset")
    expect(page({ name: "notFound", hash: "trsh" })).toBe("Page not found")
  })
})
