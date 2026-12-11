import { describe, expect, it } from "vitest"
import type { ERepository } from "@/core/types/types"
import { messageSetsContaining } from "./messageSetIndex"

const REPO: ERepository = {
  businessAreas: [],
  messageSets: [
    {
      name: "Scheme",
      definition: "",
      messageIdentifiers: ["pacs.008.001.08", "pacs.002.001.12"],
    },
    {
      name: "Reporting",
      definition: "",
      messageIdentifiers: ["camt.053.001.09", "pacs.002.001.12"],
    },
    {
      name: "Repeats",
      definition: "",
      messageIdentifiers: ["camt.053.001.09", "camt.053.001.09"],
    },
  ],
}

const names = (identifier: string, repo = REPO) =>
  messageSetsContaining(repo, identifier).map((s) => s.name)

describe("messageSetsContaining", () => {
  it("lists every set containing the message, in repository order", () => {
    expect(names("pacs.008.001.08")).toEqual(["Scheme"])
    expect(names("pacs.002.001.12")).toEqual(["Scheme", "Reporting"])
  })

  it("counts a set once even when it names the message twice", () => {
    expect(names("camt.053.001.09")).toEqual(["Reporting", "Repeats"])
  })

  it("is per version — another version of the family is not a member", () => {
    expect(names("pacs.008.001.10")).toEqual([])
  })

  it("returns nothing for a repository without message sets", () => {
    expect(names("pacs.008.001.08", { businessAreas: [] })).toEqual([])
  })
})
