import "fake-indexeddb/auto"
import { afterEach, describe, expect, it } from "vitest"
import type { MessageImplementationGuide } from "@/core/types/types"
import { deleteDatabase } from "./db"
import { deleteMig, saveMig } from "./migStore"
import { STORE_MIG, STORE_TRASH } from "./schema"
import { closeSync, publishChange, subscribeStorage } from "./sync"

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

  it("announces a save, and a delete", async () => {
    const otherTab = new BroadcastChannel("iso20022-storage")
    const seen: unknown[] = []
    otherTab.onmessage = (e) => seen.push(e.data)

    await saveMig(mig("a"))
    await deleteMig("a")
    await settle(() => seen.length >= 2)

    expect(seen).toEqual([
      { store: STORE_MIG, id: "a" },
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
