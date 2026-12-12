import "fake-indexeddb/auto"
import { afterEach, describe, expect, it, vi } from "vitest"
import {
  type ConnectionEvent,
  deleteDatabase,
  openDB,
  request,
  subscribeConnection,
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

describe("openDB — a database another tab holds or takes", () => {
  /** The events `openDB` announces while the returned `stop` isn't called. */
  function recordEvents(): { events: ConnectionEvent[]; stop: () => void } {
    const events: ConnectionEvent[] = []
    return { events, stop: subscribeConnection((e) => events.push(e)) }
  }

  /** What a tab on an *older* build holds: a v2 connection that never lets go. */
  function openOldBuildConnection(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 2)
      req.onupgradeneeded = () => {
        for (const name of ["eRepository", "mig", "revision", "trash"]) {
          req.result.createObjectStore(name)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }

  /** What a tab on a *newer* build does: open the next schema version. */
  function openNewBuildConnection(
    onBlocked: () => void = () => {}
  ): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION + 1)
      req.onblocked = onBlocked
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  }

  it("says it is blocked by an older tab, then opens once that tab closes", async () => {
    const old = await openOldBuildConnection()
    const { events, stop } = recordEvents()

    const opening = openDB()
    await vi.waitFor(() => expect(events).toEqual(["blocked"]))

    old.close()
    const db = await opening
    expect(db.version).toBe(DB_VERSION)
    stop()
  })

  it("lets a newer tab upgrade instead of blocking it", async () => {
    await withStore(STORE_MIG, (s) => s.put({ name: "A" }, "A"), "readwrite")
    const { events, stop } = recordEvents()

    let blocked = false
    const newer = await openNewBuildConnection(() => {
      blocked = true
    })

    expect(blocked).toBe(false)
    expect(events).toEqual(["upgraded"])
    newer.close()
    stop()
  })

  it("refuses storage in the tab a newer build has superseded", async () => {
    await openDB()
    const newer = await openNewBuildConnection()

    // Not a `VersionError` from asking for a version the database has left
    // behind — and no request at all, so nothing can queue behind the upgrade.
    const open = vi.spyOn(indexedDB, "open")
    await expect(withStore(STORE_MIG, (s) => s.getAllKeys())).rejects.toThrow(
      /newer version/i
    )
    expect(open).not.toHaveBeenCalled()
    open.mockRestore()
    newer.close()
  })

  it("lets another tab's reset through, and doesn't re-create what it deleted", async () => {
    await withStore(STORE_MIG, (s) => s.put({ name: "A" }, "A"), "readwrite")
    const { events, stop } = recordEvents()

    // The other tab's delete: a raw request, since ours would close first.
    await request(indexedDB.deleteDatabase(DB_NAME))

    expect(events).toEqual(["deleted"])
    await expect(
      withStore(STORE_MIG, (s) => s.put({ name: "A" }, "A"), "readwrite")
    ).rejects.toThrow(/reset in another tab/i)
    expect((await indexedDB.databases()).map((d) => d.name)).not.toContain(
      DB_NAME
    )
    stop()
  })

  it("opens afresh once this tab resets the database itself", async () => {
    await openDB()
    await request(indexedDB.deleteDatabase(DB_NAME))

    await deleteDatabase()
    expect(await withStore(STORE_MIG, (s) => s.getAllKeys())).toEqual([])
  })

  it("reopens after the browser closes the connection underneath it", async () => {
    const first = await openDB()
    // What the browser fires when it drops a connection on its own (storage
    // cleared from the settings, a failing disk). The fake never does, and
    // refuses a dispatched event, so call the handler as the browser would.
    first.onclose?.(new Event("close"))
    first.close()

    const second = await openDB()
    expect(second).not.toBe(first)
    expect(await withStore(STORE_MIG, (s) => s.getAllKeys())).toEqual([])
  })

  it("stops announcing to a listener that unsubscribed", async () => {
    await openDB()
    const { events, stop } = recordEvents()
    stop()

    const newer = await openNewBuildConnection()
    expect(events).toEqual([])
    newer.close()
  })
})
