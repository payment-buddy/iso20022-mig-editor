import "fake-indexeddb/auto"
import { afterEach, describe, expect, it } from "vitest"
import {
  deleteDatabase,
  request,
  STORE_MIG,
  STORE_REVISION,
  STORE_TRASH,
  withStore,
  withStores,
} from "./db"

afterEach(async () => {
  await deleteDatabase()
})

describe("withStores", () => {
  it("commits writes across several stores as one unit", async () => {
    await withStores(
      [STORE_MIG, STORE_REVISION],
      "readwrite",
      async (stores) => {
        stores[STORE_MIG].put({ name: "A" }, "A:1.0")
        stores[STORE_REVISION].put([], "A:1.0")
      }
    )

    expect(await withStore(STORE_MIG, (s) => s.get("A:1.0"))).toEqual({
      name: "A",
    })
    expect(await withStore(STORE_REVISION, (s) => s.get("A:1.0"))).toEqual([])
  })

  it("rolls every store back when the body throws", async () => {
    await withStore(
      STORE_MIG,
      (s) => s.put({ name: "A" }, "A:1.0"),
      "readwrite"
    )

    await expect(
      withStores([STORE_MIG, STORE_TRASH], "readwrite", async (stores) => {
        stores[STORE_TRASH].put({ deletedAt: 1 }, "A:1.0")
        stores[STORE_MIG].delete("A:1.0")
        throw new Error("boom")
      })
    ).rejects.toThrow("boom")

    // Neither half of the move survived: the MIG is still active, not trashed.
    expect(await withStore(STORE_MIG, (s) => s.get("A:1.0"))).toEqual({
      name: "A",
    })
    expect(await withStore(STORE_TRASH, (s) => s.get("A:1.0"))).toBeUndefined()
  })

  it("keeps the transaction live across an awaited request", async () => {
    await withStore(
      STORE_MIG,
      (s) => s.put({ name: "A" }, "A:1.0"),
      "readwrite"
    )

    // A read whose result decides a write in the same transaction — the shape
    // every cross-store flow uses.
    await withStores([STORE_MIG, STORE_TRASH], "readwrite", async (stores) => {
      const found = await request(stores[STORE_MIG].get("A:1.0"))
      if (found) {
        stores[STORE_TRASH].put({ mig: found, deletedAt: 7 }, "A:1.0")
        stores[STORE_MIG].delete("A:1.0")
      }
    })

    expect(await withStore(STORE_MIG, (s) => s.get("A:1.0"))).toBeUndefined()
    expect(await withStore(STORE_TRASH, (s) => s.get("A:1.0"))).toMatchObject({
      deletedAt: 7,
    })
  })

  it("returns the body's value", async () => {
    const n = await withStores([STORE_MIG], "readonly", () => 42)
    expect(n).toBe(42)
  })
})
