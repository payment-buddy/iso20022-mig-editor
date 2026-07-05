import { describe, expect, it } from "vitest"
import { parseAllDocuments } from "yaml"
import type { MessageImplementationGuide } from "@/core/types/types"
import { buildMigDownload } from "./downloadMigs"

function mig(name: string, version: string): MessageImplementationGuide {
  return {
    id: `${name}:${version}`,
    name,
    version,
    messageIdentifier: "pacs.008.001.08",
    elementOverrides: {},
  }
}

const docsOf = (content: string) =>
  parseAllDocuments(content).map((d) => d.toJS() as MessageImplementationGuide)

describe("buildMigDownload", () => {
  it("returns null for an empty selection", () => {
    expect(buildMigDownload([])).toBeNull()
  })

  it("names a single MIG after itself and serializes a one-document stream", () => {
    const file = buildMigDownload([mig("EPC", "1.0")])!
    expect(file.filename).toBe("EPC-1.0.yaml")
    // A lone MIG opens on its own content, not on a `---` marker.
    expect(file.content.startsWith("formatVersion: 1\n")).toBe(true)
    expect(docsOf(file.content)).toHaveLength(1)
    expect(docsOf(file.content)[0]).toMatchObject({
      name: "EPC",
      version: "1.0",
    })
  })

  it("combines many MIGs into one multi-document stream file", () => {
    const file = buildMigDownload([mig("B", "1"), mig("A", "1")])!
    expect(file.filename).toBe("MessageImplementationGuides.yaml")
    // One document per MIG, sorted by name:version.
    expect(docsOf(file.content).map((m) => m.name)).toEqual(["A", "B"])
  })

  it("forwards the per-MIG path-order resolver to the serializer", () => {
    const m = {
      ...mig("EPC", "1.0"),
      elementOverrides: {
        "/Doc/Zzz": { minOccurs: 0 },
        "/Doc/Aaa": { minOccurs: 0 },
      },
    }
    const order = new Map([
      ["/Doc/Zzz", 0],
      ["/Doc/Aaa", 1],
    ])
    const file = buildMigDownload([m], () => order)!
    expect(file.content.indexOf("/Doc/Zzz")).toBeLessThan(
      file.content.indexOf("/Doc/Aaa")
    )
  })
})
