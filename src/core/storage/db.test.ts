import "fake-indexeddb/auto"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  deleteDatabase,
  request,
  STORE_MIG,
  STORE_REVISION,
  STORE_TRASH,
  withStore,
  withStores,
} from "./db"
import { DB_NAME, DB_VERSION } from "./schema"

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

describe("deleteDatabase", () => {
  /** A connection this module doesn't know about — i.e. what another tab has. */
  function openForeignConnection(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }

  /** Read through an existing connection: a pending delete queues new opens. */
  function keysVia(db: IDBDatabase): Promise<IDBValidKey[]> {
    return request(
      db.transaction(STORE_MIG).objectStore(STORE_MIG).getAllKeys()
    )
  }

  it("deletes the data when nothing else holds the database", async () => {
    await withStore(STORE_MIG, (s) => s.put({ name: "A" }, "A"), "readwrite")
    await deleteDatabase()

    expect(await withStore(STORE_MIG, (s) => s.getAllKeys())).toEqual([])
  })

  it("reports a blocking tab instead of resolving over intact data", async () => {
    await withStore(STORE_MIG, (s) => s.put({ name: "A" }, "A"), "readwrite")

    // `closeDB` only closes our own connection, so this one blocks the delete.
    const foreign = await openForeignConnection()
    let blocked = false
    const deleting = deleteDatabase(() => {
      blocked = true
    })

    // The old contract resolved here, claiming success over untouched data.
    await vi.waitFor(() => expect(blocked).toBe(true))
    expect(await keysVia(foreign)).toEqual(["A"])

    // Closing the blocking tab lets the pending delete complete on its own.
    foreign.close()
    await deleting
    expect(await withStore(STORE_MIG, (s) => s.getAllKeys())).toEqual([])
  })
})
