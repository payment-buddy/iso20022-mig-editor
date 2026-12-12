// Raw IndexedDB wrapper (no dependency). One database, four object stores.
//
// Schema v3: MIGs are keyed by their stable `id`
// rather than by `name:version`, revision histories are exploded into one
// record per revision (`[migId, seq]`), and every record carries the
// `schemaVersion` that wrote it. The v2 → v3 transform runs inside the
// `versionchange` transaction (`migrateV2ToV3`): if any part of it fails the
// transaction aborts and the database is left untouched at v2, so there is no
// half-migrated state to recover from.

import { migrateV2ToV3 } from "./migrateV3"
import {
  DB_NAME,
  DB_VERSION,
  MIG_BY_KEY,
  REVISION_BY_MIG_AT,
  STORE_EREPOSITORY,
  STORE_MIG,
  STORE_REVISION,
  STORE_TRASH,
} from "./schema"

let dbPromise: Promise<IDBDatabase> | null = null

/**
 * What can happen to the connection because of *another tab* — the app's two
 * stale-tab cases, seen from either side:
 *
 * - `blocked`: this tab needs to upgrade the schema, and a tab on an older
 *   build still holds the database. The open stays pending and completes on
 *   its own once that tab closes or reloads.
 * - `upgraded`: a tab on a newer build upgraded the schema. This tab let go of
 *   its connection so as not to block it, and can no longer use storage.
 * - `deleted`: another tab reset the database; likewise.
 *
 * After `upgraded` or `deleted` only a reload helps: see {@link superseded}.
 */
export type ConnectionEvent = "blocked" | "upgraded" | "deleted"

const listeners = new Set<(event: ConnectionEvent) => void>()

/** Listen for {@link ConnectionEvent}s. Returns an unsubscribe function. */
export function subscribeConnection(
  listener: (event: ConnectionEvent) => void
): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function announce(event: ConnectionEvent): void {
  for (const listener of listeners) listener(event)
}

/**
 * Set once another tab has upgraded or deleted the database: why every later
 * `openDB()` in this tab is refused. Reopening would be wrong both ways — an
 * upgraded database rejects this build's older version with a bare
 * `VersionError`, and a deleted one would be silently re-created, empty, for
 * the next autosave to write one orphaned MIG into. This tab's code and its
 * in-memory state are stale; the page has to reload.
 */
let superseded: Error | null = null

/** Open (and cache) the shared connection, creating/upgrading the schema. */
export function openDB(): Promise<IDBDatabase> {
  if (superseded) return Promise.reject(superseded)
  if (dbPromise) return dbPromise
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB is not available in this environment"))
      return
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION)
    request.onupgradeneeded = (event) => {
      const db = request.result
      const tx = request.transaction!
      // Stores are out-of-line keyed throughout, so v3 changes what the keys
      // *are* without recreating a store — the data transform below can then
      // run as plain puts, after the schema work is already done.
      // eRepository: single record (key RECORD_KEY). mig/revision/trash: keyed.
      if (!db.objectStoreNames.contains(STORE_EREPOSITORY)) {
        db.createObjectStore(STORE_EREPOSITORY)
      }
      if (!db.objectStoreNames.contains(STORE_MIG)) {
        db.createObjectStore(STORE_MIG)
      }
      if (!db.objectStoreNames.contains(STORE_REVISION)) {
        db.createObjectStore(STORE_REVISION)
      }
      // v2: soft-deleted MIGs (a self-contained record per key — see trashStore).
      if (!db.objectStoreNames.contains(STORE_TRASH)) {
        db.createObjectStore(STORE_TRASH)
      }

      // v3 indexes. Legacy records don't carry these key paths, so they simply
      // aren't indexed until the transform below rewrites them.
      const migStore = tx.objectStore(STORE_MIG)
      if (!migStore.indexNames.contains(MIG_BY_KEY)) {
        migStore.createIndex(MIG_BY_KEY, "key")
      }
      const revisionStore = tx.objectStore(STORE_REVISION)
      if (!revisionStore.indexNames.contains(REVISION_BY_MIG_AT)) {
        revisionStore.createIndex(REVISION_BY_MIG_AT, ["migId", "revision.at"])
      }

      if (event.oldVersion > 0 && event.oldVersion < 3) migrateV2ToV3(tx)
    }
    // A tab on an older build holds the database and — being older than this
    // handler — won't let go. Nothing to retry: the request stays pending and
    // succeeds by itself when that tab goes away. Say so, or the app sits on
    // its spinner with no word of why.
    request.onblocked = () => announce("blocked")
    request.onsuccess = () => {
      const db = request.result
      // Another tab wants a newer schema (or to delete the database). Holding
      // on would leave it blocked for as long as this tab lives, so let go;
      // `close()` still lets the transactions already running finish.
      db.onversionchange = (event) => {
        const deleted = event.newVersion === null
        superseded = new Error(
          deleted
            ? "Local storage was reset in another tab. Reload this tab."
            : "A newer version of the app upgraded local storage in another tab. Reload this tab."
        )
        db.close()
        if (dbPromise === opening) dbPromise = null
        announce(deleted ? "deleted" : "upgraded")
      }
      // The browser closed the connection underneath us (storage cleared from
      // its settings, a disk fault). Drop it so the next call opens a new one
      // instead of failing on this one for the rest of the session.
      db.onclose = () => {
        if (dbPromise === opening) dbPromise = null
      }
      resolve(db)
    }
    request.onerror = () => reject(request.error)
  })
  const opening = dbPromise
  // If opening fails, drop the cached rejection so a later call can retry.
  opening.catch(() => {
    if (dbPromise === opening) dbPromise = null
  })
  return opening
}

/** Close the cached connection (required before deleting the database). */
export async function closeDB(): Promise<void> {
  if (!dbPromise) return
  const pending = dbPromise
  dbPromise = null
  try {
    const db = await pending
    db.close()
  } catch {
    // open failed; nothing to close
  }
}

// The store names travel with the connection for every existing consumer.
export {
  MIG_BY_KEY,
  REVISION_BY_MIG_AT,
  STORE_EREPOSITORY,
  STORE_MIG,
  STORE_REVISION,
  STORE_TRASH,
} from "./schema"

/** The stores a `withStores` body was opened over, by name. */
export type StoreMap = Record<string, IDBObjectStore>

/** A promise for one request's result — the only thing safe to `await` inside
 *  a `withStores` body (see the caveat there). */
export function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

/**
 * Run one transaction across several stores and resolve when it **commits** —
 * so a cross-store flow (trashing a MIG writes the trash record and drops the
 * MIG *and* its revisions) either lands whole or not at all. A throw from `fn`
 * aborts the transaction, rolling back anything it already wrote.
 *
 * Caveat, inherent to IndexedDB: a transaction goes inactive as soon as control
 * returns to the event loop. `fn` may `await` the `request(...)` promises of
 * requests it issued — those resume inside the request's own callback, while
 * the transaction is live — but awaiting anything else (a fetch, a timer,
 * another transaction) lets it auto-commit underneath.
 */
export async function withStores<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  fn: (stores: StoreMap) => T | Promise<T>
): Promise<T> {
  const db = await openDB()
  const tx = db.transaction(storeNames, mode)
  const stores: StoreMap = {}
  for (const name of storeNames) stores[name] = tx.objectStore(name)

  const committed = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error ?? new Error("Transaction aborted"))
  })

  let result: T
  try {
    result = await fn(stores)
  } catch (err) {
    try {
      tx.abort()
    } catch {
      // already finished — nothing to roll back
    }
    // Swallow the abort rejection; the caller gets the original cause.
    committed.catch(() => {})
    throw err
  }
  await committed
  return result
}

/**
 * Run a single-store transaction and resolve, once it commits, with the
 * request's result. `mode` defaults to "readonly"; pass "readwrite" for
 * mutations.
 */
export async function withStore<T>(
  storeName: string,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
  mode: IDBTransactionMode = "readonly"
): Promise<T> {
  return withStores([storeName], mode, (stores) =>
    request(fn(stores[storeName]))
  )
}

/**
 * Delete the entire database (recovery / "start fresh"). Closes the connection
 * first, and resolves only once the delete has actually happened.
 *
 * `closeDB` closes *this* tab's connection, but another tab holding one blocks
 * the delete: `blocked` fires and the request stays **pending**, then completes
 * on its own the moment that tab goes away. So there is nothing to retry, and
 * resolving on `blocked` would have been a lie — it reported success with every
 * record still in place, which is how the reset screens came to say "Local
 * storage cleared" over intact data. Instead we keep waiting and hand the
 * caller `onBlocked`, so the UI can explain what it is waiting for. Note a
 * pending delete also queues every later `openDB()` behind it, so there is no
 * way to carry on regardless.
 */
export async function deleteDatabase(onBlocked?: () => void): Promise<void> {
  await closeDB()
  return new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase(DB_NAME)
    req.onsuccess = () => {
      // Whatever another tab did to the old database, this is a new one.
      superseded = null
      resolve()
    }
    req.onerror = () => reject(req.error)
    req.onblocked = () => onBlocked?.()
  })
}
