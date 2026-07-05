import "fake-indexeddb/auto"
import { afterEach, describe, expect, it } from "vitest"
import type { Revision } from "@/core/mig/revisions"
import type { MessageImplementationGuide } from "@/core/types/types"
import { deleteDatabase } from "./db"
import {
  appendRevisions,
  deleteRevisions,
  loadLatestRevisionTimes,
  loadRevisions,
  replaceRevisions,
} from "./revisionStore"

const mig = (id: string, name: string): MessageImplementationGuide => ({
  id,
  name,
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {},
})

const rev = (id: string, at = 1): Revision => ({
  id,
  at,
  mig: mig("m", "EPC"),
  summary: "Initial",
})

afterEach(async () => {
  await deleteDatabase()
})

describe("revision persistence", () => {
  it("returns [] before anything is stored", async () => {
    expect(await loadRevisions("m")).toEqual([])
  })

  it("appends revisions and loads them oldest → newest", async () => {
    await appendRevisions("m", [rev("a"), rev("b")])
    await appendRevisions("m", [rev("c")])
    expect((await loadRevisions("m")).map((r) => r.id)).toEqual(["a", "b", "c"])
  })

  it("orders by position, not by id or timestamp", async () => {
    // Ten entries: a lexicographic ordering would put "r10" before "r2".
    await appendRevisions(
      "m",
      Array.from({ length: 11 }, (_, i) => rev(`r${i}`, 100))
    )
    expect((await loadRevisions("m")).map((r) => r.id)).toEqual(
      Array.from({ length: 11 }, (_, i) => `r${i}`)
    )
  })

  it("keeps each MIG's history separate", async () => {
    await appendRevisions("m1", [rev("a")])
    await appendRevisions("m2", [rev("b"), rev("c")])
    expect(await loadRevisions("m1")).toHaveLength(1)
    expect(await loadRevisions("m2")).toHaveLength(2)
  })

  it("replaces a whole history (restore) and deletes one", async () => {
    await appendRevisions("m", [rev("a"), rev("b")])
    await replaceRevisions("m", [rev("z")])
    expect((await loadRevisions("m")).map((r) => r.id)).toEqual(["z"])

    await deleteRevisions("m")
    expect(await loadRevisions("m")).toEqual([])
  })

  it("reports the latest revision time per requested MIG", async () => {
    await appendRevisions("a", [rev("a0", 100), rev("a1", 200)])
    await appendRevisions("b", [rev("b0", 50)])
    expect(await loadLatestRevisionTimes(["a", "b", "no-history"])).toEqual({
      a: 200,
      b: 50,
    })
    expect(await loadLatestRevisionTimes([])).toEqual({})
  })
})
