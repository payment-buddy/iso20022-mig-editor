// Persistence for soft-deleted ("trashed") MIGs. Each trash record is
// self-contained — the MIG, its revision history, and a `deletedAt` timestamp —
// keyed by the MIG's stable `id` in the `trash` object store. Deleting a MIG
// moves it here (out of the active mig/revision stores); restoring writes it
// (and its history) back; purging/emptying removes it for good. Retention is
// manual: the trash is only cleared by the user (no auto-purge).
//
// Trash and restore each *move* a MIG across three stores, so they run as one
// `withStores` transaction: a failure part-way can't leave a MIG both trashed
// and active, or lose its history between the two.

import { getMigKey } from "@/core/mig/migKey"
import type { Revision } from "@/core/mig/revisions"
import type { MessageImplementationGuide } from "@/core/types/types"
import {
  MIG_BY_KEY,
  request,
  STORE_MIG,
  STORE_REVISION,
  STORE_TRASH,
  withStore,
  withStores,
} from "./db"
import {
  migKeyRange,
  migRecord,
  revisionRecords,
  trashRecord,
  type MigRecord,
  type RevisionRecord,
  type TrashRecord,
} from "./schema"
import { publishChange } from "./sync"

export type TrashedMig = {
  mig: MessageImplementationGuide
  revisions: Revision[]
  /** When it was moved to the trash (`Date.now()`). */
  deletedAt: number
}

/** All trashed MIGs, newest deletion first. */
export async function loadTrash(): Promise<TrashedMig[]> {
  const all = await withStore<TrashRecord[]>(STORE_TRASH, (s) => s.getAll())
  return all
    .map(({ mig, revisions, deletedAt }) => ({ mig, revisions, deletedAt }))
    .sort((a, b) => b.deletedAt - a.deletedAt)
}

/** How many MIGs are in the trash. */
export async function loadTrashCount(): Promise<number> {
  return withStore<number>(STORE_TRASH, (s) => s.count())
}

/**
 * Move a MIG (and its revision history) into the trash, removing it from the
 * active mig/revision stores — one atomic transaction. No-op if the MIG isn't
 * found.
 */
export async function trashMig(id: string, deletedAt: number): Promise<void> {
  await withStores(
    [STORE_MIG, STORE_REVISION, STORE_TRASH],
    "readwrite",
    async (stores) => {
      const record = await request<MigRecord | undefined>(
        stores[STORE_MIG].get(id)
      )
      if (!record) return
      const history = await request<RevisionRecord[]>(
        stores[STORE_REVISION].getAll(migKeyRange(id))
      )
      stores[STORE_TRASH].put(
        trashRecord(
          record.mig,
          history.map((r) => r.revision),
          deletedAt
        ),
        id
      )
      stores[STORE_MIG].delete(id)
      stores[STORE_REVISION].delete(migKeyRange(id))
    }
  )
  publishChange({ store: STORE_MIG, id, deleted: true })
  publishChange({ store: STORE_TRASH })
}

/**
 * Restore a trashed MIG (and its history) to the active stores — one atomic
 * transaction. No-op if absent. If another MIG has taken its `name:version`
 * meanwhile the restored one replaces it (v2's behaviour, now explicit):
 * `name:version` stays unique, and the trash is not a place to resolve clashes.
 *
 * The displaced MIG's removal is announced like any other deletion: a tab with
 * an editor open on it must hear that its MIG is gone.
 */
export async function restoreFromTrash(id: string): Promise<void> {
  const displacedId = await withStores(
    [STORE_MIG, STORE_REVISION, STORE_TRASH],
    "readwrite",
    async (stores): Promise<string | null> => {
      const record = await request<TrashRecord | undefined>(
        stores[STORE_TRASH].get(id)
      )
      if (!record) return null
      const key = getMigKey(record.mig)
      const clash = await request<MigRecord | undefined>(
        stores[STORE_MIG].index(MIG_BY_KEY).get(key)
      )
      const displaced = clash && clash.id !== record.mig.id ? clash.id : null
      if (displaced !== null) {
        stores[STORE_MIG].delete(displaced)
        stores[STORE_REVISION].delete(migKeyRange(displaced))
      }
      stores[STORE_MIG].put(migRecord(record.mig), record.mig.id)
      stores[STORE_REVISION].delete(migKeyRange(record.mig.id))
      for (const rev of revisionRecords(record.mig.id, record.revisions))
        stores[STORE_REVISION].put(rev, [rev.migId, rev.seq])
      stores[STORE_TRASH].delete(id)
      return displaced
    }
  )
  if (displacedId !== null)
    publishChange({ store: STORE_MIG, id: displacedId, deleted: true })
  publishChange({ store: STORE_MIG, id, rev: 1 })
  publishChange({ store: STORE_TRASH })
}

/** Permanently delete one trashed MIG. */
export async function purgeFromTrash(id: string): Promise<void> {
  await withStore(STORE_TRASH, (s) => s.delete(id), "readwrite")
  publishChange({ store: STORE_TRASH })
}

/** Permanently delete every trashed MIG. */
export async function emptyTrash(): Promise<void> {
  await withStore(STORE_TRASH, (s) => s.clear(), "readwrite")
  publishChange({ store: STORE_TRASH })
}
