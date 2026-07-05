import { describe, expect, it } from "vitest"
import type {
  MessageImplementationGuide,
  MigDocument,
} from "@/core/types/types"
import { adoptMigDocuments, toMigDocument, toMigDocuments } from "./migDocument"

const stored = (
  id: string,
  name: string,
  over: Partial<MessageImplementationGuide> = {}
): MessageImplementationGuide => ({
  id,
  name,
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {},
  ...over,
})

const doc = (name: string, over: Partial<MigDocument> = {}): MigDocument => ({
  name,
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {},
  ...over,
})

// Deterministic ids, so an adopted batch can be asserted on.
const minter = () => {
  let n = 0
  return () => `new-${n++}`
}

describe("toMigDocument", () => {
  it("drops the id and names the parent by `name:version`", () => {
    const epc = stored("epc", "EPC", { version: "2023" })
    const bank = stored("bank", "Bank", { parent: { kind: "id", id: "epc" } })
    expect(
      toMigDocument(bank, (id) => (id === "epc" ? "EPC:2023" : undefined))
    ).toEqual({
      name: "Bank",
      version: "1.0",
      messageIdentifier: "pacs.008.001.08",
      parentMIG: "EPC:2023",
      elementOverrides: {},
    })
    expect(toMigDocument(epc, () => undefined)).not.toHaveProperty("id")
  })

  it("writes an unresolved key link through, so a later import reconnects it", () => {
    const bank = stored("bank", "Bank", {
      parent: { kind: "key", key: "EPC:2023" },
    })
    expect(toMigDocument(bank, () => undefined).parentMIG).toBe("EPC:2023")
  })

  it("omits an id link the pool can't name — a file can't reference an unknown MIG", () => {
    const bank = stored("bank", "Bank", { parent: { kind: "id", id: "gone" } })
    expect(toMigDocument(bank, () => undefined)).not.toHaveProperty("parentMIG")
  })

  it("names links within the exported set by default", () => {
    const epc = stored("epc", "EPC", { version: "2023" })
    const bank = stored("bank", "Bank", { parent: { kind: "id", id: "epc" } })
    expect(toMigDocuments([epc, bank]).map((d) => d.parentMIG)).toEqual([
      undefined,
      "EPC:2023",
    ])
    // Exporting the child alone: the pool supplies the parent's name.
    expect(toMigDocuments([bank], [epc, bank])[0].parentMIG).toBe("EPC:2023")
  })
})

describe("adoptMigDocuments", () => {
  it("mints an id per document and resolves parents within the batch", () => {
    const [epc, bank] = adoptMigDocuments(
      [doc("EPC", { version: "2023" }), doc("Bank", { parentMIG: "EPC:2023" })],
      [],
      minter()
    )
    expect(epc.id).toBe("new-0")
    expect(bank.id).toBe("new-1")
    expect(bank.parent).toEqual({ kind: "id", id: "new-0" })
  })

  it("takes over the id of the MIG it replaces, so history and children survive", () => {
    const existing = stored("epc", "EPC", { version: "2023" })
    const [adopted] = adoptMigDocuments(
      [doc("EPC", { version: "2023", description: "reimported" })],
      [existing],
      minter()
    )
    expect(adopted.id).toBe("epc")
    expect(adopted.description).toBe("reimported")
  })

  it("resolves a parent against the stored MIGs when the batch doesn't hold it", () => {
    const existing = stored("epc", "EPC", { version: "2023" })
    const [bank] = adoptMigDocuments(
      [doc("Bank", { parentMIG: "EPC:2023" })],
      [existing],
      minter()
    )
    expect(bank.parent).toEqual({ kind: "id", id: "epc" })
  })

  it("keeps a parent nothing carries as an unresolved key", () => {
    const [bank] = adoptMigDocuments(
      [doc("Bank", { parentMIG: "Nowhere:9" })],
      [],
      minter()
    )
    expect(bank.parent).toEqual({ kind: "key", key: "Nowhere:9" })
  })

  it("leaves a parentless document without a link", () => {
    const [m] = adoptMigDocuments([doc("Solo")], [], minter())
    expect(m).not.toHaveProperty("parent")
  })

  it("round-trips: adopt → document → adopt is stable", () => {
    const first = adoptMigDocuments(
      [doc("EPC", { version: "2023" }), doc("Bank", { parentMIG: "EPC:2023" })],
      [],
      minter()
    )
    const again = adoptMigDocuments(toMigDocuments(first), first, minter())
    expect(again).toEqual(first)
  })
})
