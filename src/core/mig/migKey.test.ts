import { describe, expect, it, vi } from "vitest"
import { getMigKey, migsById, migsByKey, newMigId } from "./migKey"
import type { MessageImplementationGuide } from "@/core/types/types"

const mig = (id: string, name: string): MessageImplementationGuide => ({
  id,
  name,
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {},
})

describe("getMigKey", () => {
  it("joins name and version with a colon", () => {
    expect(getMigKey({ name: "EPC-SCTInst", version: "2023" })).toBe(
      "EPC-SCTInst:2023"
    )
  })
})

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe("newMigId", () => {
  it("mints distinct v4 UUIDs", () => {
    const a = newMigId()
    expect(a).toMatch(UUID)
    expect(newMigId()).not.toBe(a)
  })

  it("falls back to getRandomValues where randomUUID is unavailable", () => {
    // A plain `http://` origin is not a secure context, so it exposes
    // `getRandomValues` but not `randomUUID` — identity must survive that.
    vi.spyOn(globalThis, "crypto", "get").mockReturnValue({
      getRandomValues: globalThis.crypto.getRandomValues.bind(
        globalThis.crypto
      ),
    } as unknown as Crypto)

    expect(newMigId()).toMatch(UUID)
    vi.restoreAllMocks()
  })
})

describe("MIG pool indexes", () => {
  const a = mig("id-a", "A")
  const b = mig("id-b", "B")

  it("index by stable id and by human key", () => {
    expect(migsById([a, b]).get("id-b")).toBe(b)
    expect(migsByKey([a, b]).get("A:1.0")).toBe(a)
  })
})
