import "fake-indexeddb/auto"
import { afterEach, describe, expect, it } from "vitest"
import type { MessageImplementationGuide } from "@/core/types/types"
import { deleteDatabase, withStore } from "./db"
import { deleteMig, saveMig } from "./migStore"
import { STORE_MIG, STORE_TRASH, type MigRecord } from "./schema"
import { closeSync, publishChange, subscribeStorage } from "./sync"
import { restoreFromTrash, trashMig } from "./trashStore"

const mig = (id: string, name = "EPC"): MessageImplementationGuide => ({
  id,
  name,
  version: "1.0",
  messageIdentifier: "pacs.008.001.08",
  elementOverrides: {},
})

const tick = () => new Promise((r) => setTimeout(r, 0))

/**
 * Settle the channel's async delivery. `BroadcastChannel` schedules delivery on
 * the event loop with no promise about *which* turn, so waiting a fixed single
 * tick is a race (it lost roughly one run in four) — poll for the expected
 * arrivals instead, and give up after `turns` so a genuine failure still fails.
 */
async function settle(until: () => boolean, turns = 50): Promise<void> {
  for (let i = 0; i < turns && !until(); i++) await tick()
}

afterEach(async () => {
  closeSync()
  await deleteDatabase()
})

describe("storage sync", () => {
  it("carries a published change to another tab", async () => {
    // A `BroadcastChannel` never echoes to the object that posted, so a second
    // channel stands in for the other tab.
    const otherTab = new BroadcastChannel("iso20022-storage")
    const seen: unknown[] = []
    otherTab.onmessage = (e) => seen.push(e.data)

    publishChange({ store: STORE_TRASH })
    await settle(() => seen.length >= 1)

    expect(seen).toEqual([{ store: STORE_TRASH }])
    otherTab.close()
  })

  it("announces a save with the record's new rev, and a delete", async () => {
    const otherTab = new BroadcastChannel("iso20022-storage")
    const seen: unknown[] = []
    otherTab.onmessage = (e) => seen.push(e.data)

    await saveMig(mig("a"))
    await saveMig(mig("a"))
    await deleteMig("a")
    await settle(() => seen.length >= 3)

    expect(seen).toEqual([
      { store: STORE_MIG, id: "a", rev: 1 },
      { store: STORE_MIG, id: "a", rev: 2 },
      { store: STORE_MIG, id: "a", deleted: true },
    ])
    otherTab.close()
  })

  it("delivers another tab's change to a subscriber, until it unsubscribes", async () => {
    const seen: unknown[] = []
    const off = subscribeStorage((c) => seen.push(c))
    const otherTab = new BroadcastChannel("iso20022-storage")

    otherTab.postMessage({ store: STORE_TRASH })
    await settle(() => seen.length >= 1)
    expect(seen).toHaveLength(1)

    off()
    otherTab.postMessage({ store: STORE_TRASH })
    // Proving *absence* can't poll for an arrival — give delivery ample turns.
    await settle(() => false, 20)
    expect(seen).toHaveLength(1)
    otherTab.close()
  })
})

describe("rev stamps", () => {
  const revOf = async (id: string) =>
    (await withStore<MigRecord | undefined>(STORE_MIG, (s) => s.get(id)))?.rev

  it("starts at 1 and increments on every save", async () => {
    expect(await saveMig(mig("a"))).toBe(1)
    expect(await saveMig(mig("a"))).toBe(2)
    expect(await revOf("a")).toBe(2)
  })

  it("counts per record, not globally", async () => {
    await saveMig(mig("a"))
    await saveMig(mig("a"))
    expect(await saveMig(mig("b"))).toBe(1)
  })

  it("restarts for a record that was deleted and written again", async () => {
    await saveMig(mig("a"))
    await deleteMig("a")
    expect(await saveMig(mig("a"))).toBe(1)
  })

  it("restarts for a record restored from the trash", async () => {
    await saveMig(mig("a"))
    await saveMig(mig("a"))
    await trashMig("a", 1)
    await restoreFromTrash("a")
    expect(await revOf("a")).toBe(1)
  })
})
