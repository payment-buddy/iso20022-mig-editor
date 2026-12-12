import "fake-indexeddb/auto"
import { afterEach, describe, expect, it } from "vitest"
import type { MessageImplementationGuide } from "@/core/types/types"
import { deleteDatabase } from "./db"
import {
  deleteMig,
  loadAllMigs,
  loadMig,
  loadMigByKey,
  saveMig,
  updateMig,
} from "./migStore"

function makeMig(
  id: string,
  name: string,
  version: string
): MessageImplementationGuide {
  return {
    id,
    name,
    messageIdentifier: "pacs.008.001.08",
    version,
    elementOverrides: {},
  }
}

afterEach(async () => {
  await deleteDatabase()
})

describe("MIG persistence", () => {
  it("returns an empty list / null before anything is stored", async () => {
    expect(await loadAllMigs()).toEqual([])
    expect(await loadMig("nope")).toBeNull()
    expect(await loadMigByKey("Nope:1")).toBeNull()
  })

  it("saves and loads MIGs keyed by their stable id", async () => {
    await saveMig(makeMig("id-epc", "EPC", "1.0"))
    await saveMig(makeMig("id-csm", "CSM", "2.0"))

    const all = await loadAllMigs()
    expect(all).toHaveLength(2)
    expect(await loadMig("id-epc")).toMatchObject({
      name: "EPC",
      version: "1.0",
    })
  })

  it("finds a MIG by its human key, which routes still carry", async () => {
    await saveMig(makeMig("id-epc", "EPC", "1.0"))
    expect(await loadMigByKey("EPC:1.0")).toMatchObject({ id: "id-epc" })
  })

  it("replaces a MIG on re-save under the same id", async () => {
    await saveMig(makeMig("id-epc", "EPC", "1.0"))
    await saveMig({
      ...makeMig("id-epc", "EPC", "1.0"),
      description: "updated",
    })

    expect(await loadAllMigs()).toHaveLength(1)
    expect(await loadMig("id-epc")).toHaveProperty("description", "updated")
  })

  it("renaming is one record update — same id, new key, nothing else moves", async () => {
    await saveMig(makeMig("id-epc", "EPC", "1.0"))
    await saveMig(makeMig("id-epc", "EPC", "2.0"))

    expect(await loadAllMigs()).toHaveLength(1)
    expect(await loadMigByKey("EPC:1.0")).toBeNull()
    expect(await loadMigByKey("EPC:2.0")).toMatchObject({ id: "id-epc" })
  })

  it("treats different versions of the same name as distinct records", async () => {
    await saveMig(makeMig("id-1", "EPC", "1.0"))
    await saveMig(makeMig("id-2", "EPC", "2.0"))
    expect(await loadAllMigs()).toHaveLength(2)
  })

  it("updates a MIG that is stored", async () => {
    await saveMig(makeMig("id-epc", "EPC", "1.0"))
    const updated = await updateMig({
      ...makeMig("id-epc", "EPC", "1.0"),
      description: "edited",
    })
    expect(updated).toBe(true)
    expect((await loadMig("id-epc"))?.description).toBe("edited")
  })

  it("refuses to update a MIG that is gone, rather than re-create it", async () => {
    await saveMig(makeMig("id-epc", "EPC", "1.0"))
    await deleteMig("id-epc")
    const updated = await updateMig({
      ...makeMig("id-epc", "EPC", "1.0"),
      description: "edited after the delete",
    })
    expect(updated).toBe(false)
    expect(await loadAllMigs()).toEqual([])
  })

  it("deletes a MIG by id", async () => {
    await saveMig(makeMig("id-epc", "EPC", "1.0"))
    await deleteMig("id-epc")

    expect(await loadAllMigs()).toEqual([])
    expect(await loadMig("id-epc")).toBeNull()
  })
})
