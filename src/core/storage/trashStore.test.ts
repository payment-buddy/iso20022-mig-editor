import "fake-indexeddb/auto"
import { afterEach, describe, expect, it } from "vitest"
import type { MessageImplementationGuide } from "@/core/types/types"
import { deleteDatabase } from "./db"
import { loadMig, saveMig } from "./migStore"
import { appendRevisions, loadRevisions } from "./revisionStore"
import { STORE_MIG } from "./schema"
import { closeSync } from "./sync"
import {
  emptyTrash,
  loadTrash,
  loadTrashCount,
  purgeFromTrash,
  restoreFromTrash,
  trashMig,
} from "./trashStore"

const mig = (
  id: string,
  name: string,
  version = "1.0"
): MessageImplementationGuide => ({
  id,
  name,
  version,
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {},
})

afterEach(async () => {
  closeSync()
  await deleteDatabase()
})

describe("trashStore", () => {
  it("moves a MIG and its history into the trash, out of the active stores", async () => {
    await saveMig(mig("a", "A"))
    await appendRevisions("a", [
      { id: "r0", at: 1, mig: mig("a", "A"), summary: "Initial" },
    ])

    await trashMig("a", 1700)

    expect(await loadMig("a")).toBeNull()
    expect(await loadRevisions("a")).toEqual([])
    const trash = await loadTrash()
    expect(trash).toHaveLength(1)
    expect(trash[0]).toMatchObject({ deletedAt: 1700 })
    expect(trash[0].mig.name).toBe("A")
    expect(trash[0].revisions).toHaveLength(1)
    expect(await loadTrashCount()).toBe(1)
  })

  it("restores a trashed MIG with its history, removing it from the trash", async () => {
    await saveMig(mig("a", "A"))
    await appendRevisions("a", [
      { id: "r0", at: 1, mig: mig("a", "A"), summary: "Initial" },
    ])
    await trashMig("a", 1700)

    await restoreFromTrash("a")

    expect((await loadMig("a"))?.name).toBe("A")
    expect(await loadRevisions("a")).toHaveLength(1)
    expect(await loadTrash()).toEqual([])
  })

  it("restoring over a MIG that took its name:version replaces that one", async () => {
    await saveMig(mig("a", "A"))
    await trashMig("a", 1)
    // A new MIG claims the same human key while the first sits in the trash.
    await saveMig(mig("later", "A"))
    await appendRevisions("later", [
      { id: "r0", at: 1, mig: mig("later", "A"), summary: "Initial" },
    ])

    await restoreFromTrash("a")

    expect(await loadMig("later")).toBeNull()
    expect(await loadRevisions("later")).toEqual([])
    expect((await loadMig("a"))?.name).toBe("A")
  })

  it("announces the deletion of the MIG a restore displaces", async () => {
    await saveMig(mig("a", "A"))
    await trashMig("a", 1)
    await saveMig(mig("later", "A"))
    // A second channel stands in for the other tab — the one whose editor may
    // still be open on the displaced MIG.
    const otherTab = new BroadcastChannel("iso20022-storage")
    const seen: unknown[] = []
    otherTab.onmessage = (e) => seen.push(e.data)

    await restoreFromTrash("a")
    // Delivery is asynchronous with no promise about which turn: poll.
    const displaced = { store: STORE_MIG, id: "later", deleted: true }
    for (let i = 0; i < 50 && seen.length < 3; i++)
      await new Promise((r) => setTimeout(r, 0))

    expect(seen).toContainEqual(displaced)
    otherTab.close()
  })

  it("purges one entry and empties all", async () => {
    await saveMig(mig("a", "A"))
    await trashMig("a", 1)
    await saveMig(mig("b", "B"))
    await trashMig("b", 2)

    await purgeFromTrash("a")
    expect((await loadTrash()).map((t) => t.mig.name)).toEqual(["B"])

    await emptyTrash()
    expect(await loadTrashCount()).toBe(0)
  })

  it("lists the newest deletion first", async () => {
    await saveMig(mig("a", "A"))
    await trashMig("a", 100)
    await saveMig(mig("b", "B"))
    await trashMig("b", 200)

    expect((await loadTrash()).map((t) => t.mig.name)).toEqual(["B", "A"])
  })
})
