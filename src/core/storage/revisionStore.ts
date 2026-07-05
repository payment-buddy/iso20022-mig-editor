// Persistence for a MIG's revision history: one record per revision in the
// `revision` object store, keyed `[migId, seq]`.
//
// History is append-only, so `seq` — the revision's position in it — is both
// its identity within the MIG and its sort order. Appending writes only the new
// revisions instead of rewriting the whole list, and the "last modified" column
// reads one index key per MIG rather than every history.

import type { Revision } from "@/core/mig/revisions"
import { request, REVISION_BY_MIG_AT, STORE_REVISION, withStores } from "./db"
import { migKeyRange, revisionRecords, type RevisionRecord } from "./schema"
import { publishChange } from "./sync"

/** Load a MIG's revisions (oldest → newest), or `[]` if none. */
export async function loadRevisions(migId: string): Promise<Revision[]> {
  const records = await withStores([STORE_REVISION], "readonly", (stores) =>
    request<RevisionRecord[]>(stores[STORE_REVISION].getAll(migKeyRange(migId)))
  )
  // The key range yields records in `[migId, seq]` order, i.e. oldest first.
  return records.map((r) => r.revision)
}

/**
 * The most recent revision timestamp for each of `migIds` (for a "last
 * modified" column). MIGs with no history are absent. Reads one index key per
 * MIG — never a revision body.
 */
export async function loadLatestRevisionTimes(
  migIds: readonly string[]
): Promise<Record<string, number>> {
  if (migIds.length === 0) return {}
  return withStores([STORE_REVISION], "readonly", async (stores) => {
    const index = stores[STORE_REVISION].index(REVISION_BY_MIG_AT)
    const out: Record<string, number> = {}
    // Every cursor is opened before the first await, so they all run inside the
    // one live transaction.
    await Promise.all(
      migIds.map((id) => {
        const req = index.openKeyCursor(migKeyRange(id), "prev")
        return new Promise<void>((resolve, reject) => {
          req.onsuccess = () => {
            const key = req.result?.key as [string, number] | undefined
            if (key) out[id] = key[1]
            resolve()
          }
          req.onerror = () => reject(req.error)
        })
      })
    )
    return out
  })
}

/** Append revisions to a MIG's history, continuing its sequence. */
export async function appendRevisions(
  migId: string,
  revisions: readonly Revision[]
): Promise<void> {
  if (revisions.length === 0) return
  await withStores([STORE_REVISION], "readwrite", async (stores) => {
    const store = stores[STORE_REVISION]
    const existing = await request<number>(store.count(migKeyRange(migId)))
    for (const record of revisionRecords(migId, revisions, existing))
      store.put(record, [record.migId, record.seq])
  })
  publishChange({ store: STORE_REVISION, migId })
}

/** Replace a MIG's whole history (restoring one, reverting a merge). */
export async function replaceRevisions(
  migId: string,
  revisions: readonly Revision[]
): Promise<void> {
  await withStores([STORE_REVISION], "readwrite", (stores) => {
    const store = stores[STORE_REVISION]
    store.delete(migKeyRange(migId))
    for (const record of revisionRecords(migId, revisions))
      store.put(record, [record.migId, record.seq])
  })
  publishChange({ store: STORE_REVISION, migId })
}

/** Drop a MIG's revision history (e.g. when the MIG is deleted). */
export async function deleteRevisions(migId: string): Promise<void> {
  await withStores([STORE_REVISION], "readwrite", (stores) => {
    stores[STORE_REVISION].delete(migKeyRange(migId))
  })
  publishChange({ store: STORE_REVISION, migId })
}
