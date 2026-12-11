import { describe, expect, it } from "vitest"
import type { ERepository, MessageDefinition } from "@/core/types/types"
import { findMessages } from "./findMessages"

function msg(name: string, identifier: string): MessageDefinition {
  return {
    name,
    identifier,
    shortCode: identifier.split(".").slice(0, 2).join("."),
    rootElement: {} as MessageDefinition["rootElement"],
  }
}

const REPO: ERepository = {
  businessAreas: [
    {
      name: "Payments Clearing and Settlement",
      code: "pacs",
      definition: "",
      messages: [
        msg("FIToFICustomerCreditTransferV08", "pacs.008.001.08"),
        msg("FIToFICustomerCreditTransferV10", "pacs.008.001.10"),
        msg("FIToFIPaymentStatusReportV12", "pacs.002.001.12"),
      ],
    },
    {
      name: "Cash Management",
      code: "camt",
      definition: "",
      messages: [msg("BankToCustomerStatementV09", "camt.053.001.09")],
    },
  ],
}

const ids = (query: string, limit?: number) =>
  findMessages(REPO, query, limit).map((c) => c.message.identifier)

describe("findMessages", () => {
  it("lists every version for an empty query, families in code order, newest first", () => {
    expect(ids("")).toEqual([
      "camt.053.001.09",
      "pacs.002.001.12",
      "pacs.008.001.10",
      "pacs.008.001.08",
    ])
  })

  it("matches on identifier, name and business area, ignoring case", () => {
    expect(ids("PACS.008")).toEqual(["pacs.008.001.10", "pacs.008.001.08"])
    expect(ids("statement")).toEqual(["camt.053.001.09"])
    expect(ids("cash management")).toEqual(["camt.053.001.09"])
  })

  it("requires every word, in any field", () => {
    expect(ids("clearing status")).toEqual(["pacs.002.001.12"])
    expect(ids("clearing statement")).toEqual([])
  })

  it("stops at the limit", () => {
    expect(ids("", 2)).toHaveLength(2)
  })

  it("carries the business-area name for display", () => {
    expect(findMessages(REPO, "camt")[0].areaName).toBe("Cash Management")
  })
})
