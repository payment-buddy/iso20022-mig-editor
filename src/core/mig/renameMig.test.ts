import { describe, expect, it } from "vitest"
import type { MessageImplementationGuide } from "@/core/types/types"
import { renameMig } from "./renameMig"

function mig(
  id: string,
  name: string,
  version: string,
  over: Partial<MessageImplementationGuide> = {}
): MessageImplementationGuide {
  return {
    id,
    name,
    version,
    messageIdentifier: "pacs.008.001.08",
    elementOverrides: {},
    ...over,
  }
}

describe("renameMig", () => {
  it("changes only the human key — the id, and every link to it, stay put", () => {
    const parent = mig("p", "EPC", "1.0")
    const child = mig("c", "Bank", "1", { parent: { kind: "id", id: "p" } })

    const r = renameMig([parent, child], "p", "EPC", "2.0")
    expect(r).toMatchObject({ ok: true, changed: true })
    if (!r.ok) return
    expect(r.renamed).toMatchObject({ id: "p", name: "EPC", version: "2.0" })
    // Nothing to reparent: the child points at the id, which didn't move.
    expect(child.parent).toEqual({ kind: "id", id: "p" })
  })

  it("trims, and reports no change when name+version are unchanged", () => {
    const r = renameMig([mig("p", "EPC", "1.0")], "p", "  EPC  ", " 1.0 ")
    expect(r).toMatchObject({ ok: true, changed: false })
  })

  it("rejects a blank name or version", () => {
    const m = mig("p", "EPC", "1.0")
    expect(renameMig([m], "p", "", "1.0")).toMatchObject({ ok: false })
    expect(renameMig([m], "p", "EPC", "   ")).toMatchObject({ ok: false })
  })

  it("rejects an unknown MIG", () => {
    expect(renameMig([], "gone", "EPC", "1.0")).toMatchObject({ ok: false })
  })

  it("rejects a collision with a different MIG", () => {
    const r = renameMig(
      [mig("p", "EPC", "1.0"), mig("t", "Taken", "1.0")],
      "p",
      "Taken",
      "1.0"
    )
    expect(r).toEqual({
      ok: false,
      error: expect.stringContaining("already exists"),
    })
  })
})

describe("renameMig — the name rule", () => {
  const stored: MessageImplementationGuide = {
    id: "id-1",
    name: "A",
    version: "1",
    messageIdentifier: "pacs.008.001.08",
    elementOverrides: {},
  }

  it("rejects a colon in the new name", () => {
    const result = renameMig([stored], "id-1", "A:B", "1")
    expect(result).toEqual({
      ok: false,
      error: expect.stringContaining('":"') as string,
    })
  })

  it("allows a colon in the version", () => {
    expect(renameMig([stored], "id-1", "A", "2024:rev1").ok).toBe(true)
  })
})
